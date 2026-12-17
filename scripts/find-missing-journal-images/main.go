// Command find-missing-journal-images recovers Half Life journal images lost in the December 2026 upload sweep, from copies still sitting in a browser cache.
//
// It scans the local browser caches (Chrome/Chromium/Helium/Brave/Edge/Vivaldi/Opera/ Firefox/Safari, on macOS/Linux/Windows) for cached image bytes whose SHA-256 matches one of the still-missing images. Matching images are saved and zipped for upload at halflife.hackclub.com/save-journal-images. No network access; writes only when matches are found.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/term"
)

type (
	hashInfo struct {
		E string `json:"e"`
		P []string `json:"p"`
	}

	options struct {
		extras []string
		hashFile string
		maxSizeMB float64
		media bool
		out string
	}
)

// defaultOptions are the settings the interactive options screen starts from, and what a
// non-terminal run uses as-is: built-in hash list, no personal folders, no extra paths.
func defaultOptions() *options {
	home, _ := os.UserHomeDir()

	return &options{
		extras: []string{},
		maxSizeMB: 100,
		out: filepath.Join(home, "lost-journal-matches"),
	}
}

func fromSuffix(overridePath string) string {
	if overridePath == "" {
		return ""
	}

	return " from " + overridePath
}

func isTerminal(f *os.File) bool {
	return term.IsTerminal(int(f.Fd()))
}

func loadHashes(overridePath string) (map[string]hashInfo, error) {
	if overridePath == "" {
		return embeddedHashes, nil
	}

	raw, err := os.ReadFile(overridePath)
	if err != nil {
		return nil, fmt.Errorf("could not read hash list from %s: %w", overridePath, err)
	}

	// A hash file may hold the JSON text itself, double-encoded the way the original script accepted.
	var decoded any

	if err := json.Unmarshal(raw, &decoded); err != nil {
		return nil, fmt.Errorf("could not read hash list%s: %w", fromSuffix(overridePath), err)
	}

	if text, ok := decoded.(string); ok {
		if err := json.Unmarshal([]byte(text), &decoded); err != nil {
			return nil, fmt.Errorf("could not read hash list%s: %w", fromSuffix(overridePath), err)
		}
	}

	obj, ok := decoded.(map[string]any)
	if !ok {
		return nil, errors.New("the hash list is not in the expected format")
	}

	hashes := make(map[string]hashInfo, len(obj))

	for hash, value := range obj {
		info := hashInfo{}

		if entry, ok := value.(map[string]any); ok {
			if e, ok := entry["e"].(string); ok {
				info.E = e
			}

			if p, ok := entry["p"].([]any); ok {
				for _, item := range p {
					if s, ok := item.(string); ok {
						info.P = append(info.P, s)
					}
				}
			}
		}

		hashes[hash] = info
	}

	return hashes, nil
}

func maxBytesFor(opts *options) int64 {
	mb := opts.maxSizeMB
	if mb < 1 {
		mb = 1
	}

	return int64(mb * 1024 * 1024)
}

func newScanner(opts *options, hashes map[string]hashInfo) *scanner {
	return &scanner{
		hashes: hashes,
		maxBytes: maxBytesFor(opts),
		outDir: opts.out,
		matches: map[string]*match{},
	}
}

func plural(n int) string {
	if n == 1 {
		return ""
	}

	return "s"
}

func trimMB(mb float64) string {
	return strconv.FormatFloat(mb, 'g', -1, 64)
}

func summarise(stats scanStats, elapsed time.Duration, maxSizeMB float64) []string {
	lines := []string{
		fmt.Sprintf("\nScanned %d files (%d MB) in %d folders in %.1fs.", stats.FilesScanned, stats.BytesScanned/1048576, stats.DirsScanned, elapsed.Seconds()),
	}

	if stats.FilesSkipped > 0 {
		lines = append(lines, fmt.Sprintf("Skipped %d files that could not be read (locked or permission denied).", stats.FilesSkipped))
	}

	if stats.FilesTooLarge > 0 {
		lines = append(lines, fmt.Sprintf("Skipped %d files larger than %v MB.", stats.FilesTooLarge, trimMB(maxSizeMB)))
	}

	if stats.DirsUnreadable > 0 {
		lines = append(lines, fmt.Sprintf("Could not open %d folders (permission denied or in use).", stats.DirsUnreadable))
	}

	return lines
}

func runPlain(opts *options, hashes map[string]hashInfo, dirs, extraFiles []string) int {
	s := newScanner(opts, hashes)
	s.onScanning = func(path string) {
		fmt.Printf("Scanning %s\n", path)
	}
	s.onMatch = func(m *match) {
		fmt.Printf("MATCH: %s -> %s\n", strings.Join(m.Projects, ", "), m.Saved)
	}
	s.onProgress = func(st scanStats) {
		fmt.Printf("  scanned %d files (%d MB), matches %d\n", st.FilesScanned, st.BytesScanned/1048576, len(s.order))
	}

	fmt.Printf("Looking for %d still-missing images across browser cache files…\n", len(hashes))

	if len(hashes) == 0 {
		fmt.Println("Warning: the hash list is empty, so no matches can be found.")
	}

	started := time.Now()

	s.run(extraFiles, dirs)

	elapsed := time.Since(started)

	for _, line := range summarise(s.stats, elapsed, opts.maxSizeMB) {
		fmt.Println(line)
	}

	if len(s.order) == 0 {
		fmt.Println("No matching cached images were found. Nothing was written.")
		fmt.Println("If your browser cache is in a non-standard place, add it on the options screen when you run this in a terminal.")

		return 0
	}

	zipPath, err := saveMatches(opts.out, s.order)
	if err != nil {
		fmt.Printf("\nError: could not save recovered files to %s: %v\n", opts.out, err)
		fmt.Println("Try a different output folder on the options screen when you run this in a terminal.")

		return 1
	}

	fmt.Printf("\nFound %d matching image%s! Saved to %s\n", len(s.order), plural(len(s.order)), opts.out)
	fmt.Printf("Created %s\n", zipPath)
	fmt.Println("Upload that zip at https://halflife.hackclub.com/save-journal-images to put the pictures back.")

	return 0
}

func main() {
	// In a terminal the tool is interactive: an explanation, an options screen, then the
	// search. With no terminal (piped or redirected output) it runs plainly with defaults.
	if isTerminal(os.Stdin) && isTerminal(os.Stdout) {
		m := runTUI()
		if m.plainRequested {
			os.Exit(runPlain(m.resolvedOpts, m.resolvedHashes, m.resolvedDirs, m.resolvedExtras))
		}

		os.Exit(m.exitCode)
	}

	opts := defaultOptions()
	dirs, extraFiles, warnings := discover(opts)

	for _, warning := range warnings {
		fmt.Fprintln(os.Stderr, warning)
	}

	hashes, err := loadHashes("")
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}

	if len(dirs) == 0 && len(extraFiles) == 0 {
		fmt.Fprintln(os.Stderr, "No browser cache folders were found automatically.")
		os.Exit(1)
	}

	os.Exit(runPlain(opts, hashes, dirs, extraFiles))
}
