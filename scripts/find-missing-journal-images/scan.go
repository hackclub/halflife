package main

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type (
	// manifestEntry is one row of the matches.json the recovery zip carries.
	manifestEntry struct {
		Bytes int `json:"bytes"`
		Ext string `json:"ext"`
		Hash string `json:"hash"`
		Projects []string `json:"projects"`
		RecoveredFromCacheFile string `json:"recoveredFromCacheFile"`
		Saved string `json:"saved"`
	}

	// match is one recovered journal image: bytes whose SHA-256 is a still-missing hash.
	match struct {
		Bytes int `json:"bytes"`
		Data []byte `json:"-"`
		Ext string `json:"ext"`
		Hash string `json:"hash"`
		Projects []string `json:"projects"`
		Saved string `json:"saved"`
		Source string `json:"recoveredFromCacheFile"`
	}

	// scanStats accumulates what a scan has covered, for the progress line and the final summary.
	scanStats struct {
		BytesScanned int64
		DirsScanned, FilesScanned, FilesSkipped, FilesTooLarge, DirsUnreadable int
	}

	// scanner walks cache folders looking for image bytes that hash to a still-missing picture.
	scanner struct {
		hashes map[string]hashInfo
		maxBytes int64
		outDir string
		stats scanStats
		matches map[string]*match
		order []*match
		cancelled, forceStop atomic.Bool
		onMatch func(*match)
		onProgress func(scanStats)
		onScanning func(path string)
		mu sync.Mutex
		workers int
		pool sync.Pool
	}
)

var (
	gif87 = [6]byte{'G', 'I', 'F', '8', '7', 'a'}
	gif89 = [6]byte{'G', 'I', 'F', '8', '9', 'a'}
	gif8Sig = [4]byte{'G', 'I', 'F', '8'}
	jpegSig = [3]byte{0xff, 0xd8, 0xff}
	pngSig = [8]byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}
	riffSig = [4]byte{'R', 'I', 'F', 'F'}
	skipDirNames = [...]string{
		"Code Cache",
		"DawnCache",
		"DawnGraphiteCache",
		"GPUCache",
		"GrShaderCache",
		"ShaderCache",
		"VideoDecodeStats",
	}
)

// addScanStats sums two stages' counters for the cumulative display.
func addScanStats(a, b scanStats) scanStats {
	return scanStats{
		BytesScanned: a.BytesScanned + b.BytesScanned,
		DirsScanned: a.DirsScanned + b.DirsScanned,
		FilesScanned: a.FilesScanned + b.FilesScanned,
		FilesSkipped: a.FilesSkipped + b.FilesSkipped,
		FilesTooLarge: a.FilesTooLarge + b.FilesTooLarge,
		DirsUnreadable: a.DirsUnreadable + b.DirsUnreadable,
	}
}

func gifLength(buf []byte, off int) int {
	if off+13 > len(buf) {
		return 0
	}

	if !bytes.Equal(buf[off:off+6], gif87[:]) && !bytes.Equal(buf[off:off+6], gif89[:]) {
		return 0
	}

	p := off + 13

	if packed := buf[off+10]; packed&0x80 != 0 {
		p += 3 * (1 << (packed&7 + 1))
	}

	skipSubBlocks := func() bool {
		for p < len(buf) {
			n := int(buf[p])
			p++

			if n == 0 {
				return true
			}

			p += n
		}

		return false
	}

	for p < len(buf) {
		block := buf[p]
		p++

		switch block {
		case 0x3b:
			return p - off
		case 0x21:
			p++ // extension label

			if !skipSubBlocks() {
				return 0
			}
		case 0x2c:
			if p+9 > len(buf) {
				return 0
			}

			ipacked := buf[p+8]
			p += 9

			if ipacked&0x80 != 0 {
				p += 3 * (1 << (ipacked&7 + 1))
			}

			p++ // LZW minimum code size

			if !skipSubBlocks() {
				return 0
			}
		default:
			return 0
		}
	}

	return 0
}

func jpegLength(buf []byte, off int) int {
	if off+4 > len(buf) || buf[off] != 0xff || buf[off+1] != 0xd8 || buf[off+2] != 0xff {
		return 0
	}

	for p := off + 2; p+1 < len(buf); {
		if buf[p] != 0xff {
			return 0
		}

		for p < len(buf) && buf[p] == 0xff {
			p++
		}

		if p >= len(buf) {
			return 0
		}

		marker := buf[p]
		p++

		if marker == 0xd9 {
			return p - off
		}

		if marker == 0xd8 || marker == 0x01 || marker >= 0xd0 && marker <= 0xd7 {
			continue
		}

		if p+2 > len(buf) {
			return 0
		}

		l := int(binary.BigEndian.Uint16(buf[p : p+2]))
		if l < 2 || p+l > len(buf) {
			return 0
		}

		if marker == 0xda {
			p += l

			for p < len(buf) {
				if buf[p] != 0xff {
					p++
					continue
				}

				q := p + 1

				for q < len(buf) && buf[q] == 0xff {
					q++
				}

				if q >= len(buf) {
					return 0
				}

				if next := buf[q]; next == 0x00 || next >= 0xd0 && next <= 0xd7 {
					p = q + 1
					continue
				}

				p = q - 1

				break
			}
		} else {
			p += l
		}
	}

	return 0
}

func pngLength(buf []byte, off int) int {
	if off+16 > len(buf) || !bytes.Equal(buf[off:off+8], pngSig[:]) {
		return 0
	}

	for p := off + 8; p+12 <= len(buf); {
		l := int64(binary.BigEndian.Uint32(buf[p : p+4]))
		if int64(p)+12+l > int64(len(buf)) {
			return 0
		}

		typ := string(buf[p+4 : p+8])
		p += 12 + int(l)

		if typ == "IEND" {
			return p - off
		}
	}

	return 0
}

// saveMatches writes the recovered files and matches.json into outDir, then zips them beside it.
func saveMatches(outDir string, matches []*match) (string, error) {
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return "", err
	}

	manifest := make([]manifestEntry, 0, len(matches))

	for _, m := range matches {
		if err := os.WriteFile(m.Saved, m.Data, 0o644); err != nil {
			return "", err
		}

		manifest = append(manifest, manifestEntry{
			Bytes: m.Bytes,
			Ext: m.Ext,
			Hash: m.Hash,
			Projects: m.Projects,
			RecoveredFromCacheFile: m.Source,
			Saved: m.Saved,
		})
	}

	manifestText, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return "", err
	}

	if err := os.WriteFile(filepath.Join(outDir, "matches.json"), manifestText, 0o644); err != nil {
		return "", err
	}

	zipPath := strings.TrimRight(outDir, "\\/") + ".zip"

	zipFile, err := os.Create(zipPath)
	if err != nil {
		return "", err
	}

	zw := zip.NewWriter(zipFile)

	zw.RegisterCompressor(zip.Deflate, func(w io.Writer) (io.WriteCloser, error) {
		return flate.NewWriter(w, flate.BestCompression)
	})

	writeEntry := func(name string, data []byte) error {
		hdr := &zip.FileHeader{
			Name: name,
			Method: zip.Deflate,
			Modified: time.Date(1980, 1, 1, 0, 0, 0, 0, time.UTC),
		}

		w, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}

		_, err = w.Write(data)

		return err
	}

	// Close errors are the zip's real errors – a flush that fails mid-close loses the archive – so every close is threaded into the result.
	closeZip := func(err error) error {
		if cerr := zw.Close(); err == nil {
			err = cerr
		}

		if cerr := zipFile.Close(); err == nil {
			err = cerr
		}

		return err
	}

	for _, m := range matches {
		if err := writeEntry(filepath.Base(m.Saved), m.Data); err != nil {
			return "", closeZip(fmt.Errorf("writing %s into the zip: %w", m.Saved, err))
		}
	}

	if err := writeEntry("matches.json", manifestText); err != nil {
		return "", closeZip(fmt.Errorf("writing matches.json into the zip: %w", err))
	}

	if err := closeZip(nil); err != nil {
		return "", err
	}

	return zipPath, nil
}

func (s *scanner) addCandidate(buf []byte, off, length int, ext, source string) {
	if length < 8 || off+length > len(buf) {
		return
	}

	view := buf[off : off+length]
	sum := sha256.Sum256(view)
	hash := hex.EncodeToString(sum[:])
	info, known := s.hashes[hash]

	if !known {
		return
	}

	outExt := ext
	if outExt == "" {
		outExt = info.E
	}

	if outExt == "" {
		outExt = "png"
	}

	projects := info.P
	if projects == nil {
		projects = []string{}
	}

	data := make([]byte, len(view))

	copy(data, view)

	m := &match{
		Bytes: len(view),
		Data: data,
		Ext: outExt,
		Hash: hash,
		Projects: projects,
		Saved: filepath.Join(s.outDir, hash+"."+outExt),
		Source: source,
	}

	s.mu.Lock()
	if _, exists := s.matches[hash]; exists {
		s.mu.Unlock()
		return
	}

	s.matches[hash] = m
	s.order = append(s.order, m)

	s.mu.Unlock()

	if s.onMatch != nil {
		s.onMatch(m)
	}
}

func (s *scanner) incDirsUnreadable() {
	s.mu.Lock()

	s.stats.DirsUnreadable++

	s.mu.Unlock()
}

// readWholeFile reads a whole file into a pooled buffer sized from the earlier stat, so
// large files are copied exactly once instead of being grown by appends. A file that grew
// since the stat has its tail read too; one that shrank is read short. The release func
// returns the buffer to the pool (unless it is very large) and must be called when done.
func (s *scanner) readWholeFile(file string, size int64) ([]byte, func(), error) {
	f, err := os.Open(file)
	if err != nil {
		return nil, nil, err
	}

	defer func() {
		_ = f.Close()
	}()

	var holder *[]byte

	if pooled := s.pool.Get(); pooled != nil {
		holder = pooled.(*[]byte)
	}

	switch {
	case holder == nil:
		initial := make([]byte, size)
		holder = &initial
	case cap(*holder) < int(size):
		*holder = make([]byte, size)
	default:
		*holder = (*holder)[:size]
	}

	buf := *holder
	n, readErr := io.ReadFull(f, buf)

	if readErr != nil && !errors.Is(readErr, io.ErrUnexpectedEOF) && !errors.Is(readErr, io.EOF) {
		return nil, nil, readErr
	}

	buf = buf[:n]

	// The file grew between stat and read: pick up the tail rather than missing it.
	var peek [1]byte

	if extra, herr := f.Read(peek[:]); herr == nil && extra > 0 {
		rest, rerr := io.ReadAll(f)
		if rerr != nil {
			return nil, nil, rerr
		}

		buf = append(buf, peek[0])
		buf = append(buf, rest...)
		*holder = buf
	}

	release := func() {
		if cap(buf) <= 8<<20 {
			trimmed := buf[:0]

			s.pool.Put(&trimmed)
		}
	}

	return buf, release, nil
}

// statsSnapshot is a consistent copy of the counters, for display polling between progress callbacks.
func (s *scanner) statsSnapshot() scanStats {
	s.mu.Lock()

	defer s.mu.Unlock()

	return s.stats
}

// walk visits every regular file under dir (skipping shader/code caches), stopping when visit reports false or the scan is cancelled.
func (s *scanner) walk(dir string, visit func(string) bool) {
	if s.cancelled.Load() {
		return
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		s.incDirsUnreadable()
		return
	}

	for _, e := range entries {
		if s.cancelled.Load() {
			return
		}

		full := filepath.Join(dir, e.Name())

		if e.IsDir() {
			if !slices.Contains(skipDirNames[:], e.Name()) {
				s.walk(full, visit)
			}
		} else if e.Type().IsRegular() {
			if !visit(full) {
				return
			}
		}
	}
}

func (s *scanner) workerCount() int {
	if s.workers > 0 {
		return s.workers
	}

	return min(runtime.NumCPU(), 8)
}

func webpLength(buf []byte, off int) int {
	if off+12 > len(buf) {
		return 0
	}

	if string(buf[off:off+4]) != "RIFF" || string(buf[off+8:off+12]) != "WEBP" {
		return 0
	}

	total := int64(8 + binary.LittleEndian.Uint32(buf[off+4:off+8]))
	if int64(off)+total > int64(len(buf)) || total < 12 {
		return 0
	}

	return int(total)
}

func (s *scanner) scanBuffer(buf []byte, file string) {
	scanSignature := func(sig []byte, ext string, lengthOf func([]byte, int) int) {
		for start := bytes.Index(buf, sig); start != -1; {
			if s.forceStop.Load() {
				return
			}

			if l := lengthOf(buf, start); l > 0 {
				s.addCandidate(buf, start, l, ext, file)
			}

			next := bytes.Index(buf[start+1:], sig)
			if next < 0 {
				break
			}

			start = start + 1 + next
		}
	}

	scanSignature(pngSig[:], "png", pngLength)
	// One GIF8 search covers both GIF87a and GIF89a; gifLength verifies the full header.
	scanSignature(gif8Sig[:], "gif", gifLength)

	for start := bytes.Index(buf, riffSig[:]); start != -1; {
		if s.forceStop.Load() {
			return
		}

		if l := webpLength(buf, start); l > 0 {
			s.addCandidate(buf, start, l, "webp", file)
		}

		next := bytes.Index(buf[start+4:], riffSig[:])
		if next < 0 {
			break
		}

		start = start + 4 + next
	}

	for start := bytes.Index(buf, jpegSig[:]); start != -1; {
		if s.forceStop.Load() {
			return
		}

		if l := jpegLength(buf, start); l > 0 {
			s.addCandidate(buf, start, l, "jpg", file)
		}

		next := bytes.Index(buf[start+3:], jpegSig[:])
		if next < 0 {
			break
		}

		start = start + 3 + next
	}
}

// scanFile reads one cache file and carves images out of it. In the parallel run sem bounds
// how many megabytes of file bytes workers may hold at once, so a folder of maximum-size
// files cannot multiply memory by the worker count; nil means unbounded (sequential).
func (s *scanner) scanFile(file string, sem chan struct{}) {
	st, err := os.Stat(file)
	if err != nil {
		s.mu.Lock()

		s.stats.FilesSkipped++

		s.mu.Unlock()

		return
	}

	if !st.Mode().IsRegular() || st.Size() < 16 {
		return
	}

	if st.Size() > s.maxBytes {
		s.mu.Lock()

		s.stats.FilesTooLarge++

		s.mu.Unlock()

		return
	}

	if sem != nil {
		tokens := int((st.Size() + 1<<20 - 1) >> 20)

		var acquired int

		ticker := time.NewTicker(2 * time.Millisecond)

		defer ticker.Stop()

		for acquired < tokens {
			select {
			case sem <- struct{}{}:
				acquired++
			case <-ticker.C:
				if s.forceStop.Load() {
					for range acquired {
						<-sem
					}

					return
				}
			}
		}

		defer func() {
			for range tokens {
				<-sem
			}
		}()
	}

	buf, release, err := s.readWholeFile(file, st.Size())
	if err != nil {
		s.mu.Lock()

		s.stats.FilesSkipped++

		s.mu.Unlock()

		return
	}

	defer release()

	s.mu.Lock()

	s.stats.FilesScanned++
	s.stats.BytesScanned += int64(len(buf))
	scanned := s.stats.FilesScanned
	snapshot := s.stats

	s.mu.Unlock()
	s.scanBuffer(buf, file)

	if s.onProgress != nil && scanned%2000 == 0 {
		s.onProgress(snapshot)
	}
}

// run scans the extra files first, then each cache folder. With more than one worker the
// files are scanned concurrently (match order then follows completion, not discovery, which
// neither the zip nor the manifest cares about); one worker keeps the original order.
func (s *scanner) run(extraFiles, dirs []string) {
	workers := s.workerCount()
	if workers <= 1 {
		for _, file := range extraFiles {
			if s.cancelled.Load() {
				return
			}

			if s.onScanning != nil {
				s.onScanning(file)
			}

			s.scanFile(file, nil)
		}

		for _, dir := range dirs {
			if s.cancelled.Load() {
				return
			}

			if s.onScanning != nil {
				s.onScanning(dir)
			}

			s.mu.Lock()

			s.stats.DirsScanned++

			s.mu.Unlock()
			s.walk(dir, func(file string) bool {
				s.scanFile(file, nil)
				return !s.cancelled.Load()
			})
		}

		return
	}

	jobs := make(chan string, workers*4)
	sem := make(chan struct{}, 256)

	var wg sync.WaitGroup

	for range workers {
		wg.Add(1)

		go func() {
			defer wg.Done()

			for file := range jobs {
				if !s.cancelled.Load() {
					s.scanFile(file, sem)
				}
			}
		}()
	}

	for _, file := range extraFiles {
		if s.cancelled.Load() {
			break
		}

		if s.onScanning != nil {
			s.onScanning(file)
		}

		jobs <- file
	}

	for _, dir := range dirs {
		if s.cancelled.Load() {
			break
		}

		if s.onScanning != nil {
			s.onScanning(dir)
		}

		s.mu.Lock()

		s.stats.DirsScanned++

		s.mu.Unlock()
		s.walk(dir, func(file string) bool {
			jobs <- file

			return !s.cancelled.Load()
		})
	}

	close(jobs)
	wg.Wait()
}
