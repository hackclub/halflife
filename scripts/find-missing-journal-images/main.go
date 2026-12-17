// Command find-missing-journal-images recovers Half Life journal images lost in the
// December 2026 upload sweep, from copies still sitting in a browser cache.
//
// It scans the local browser caches (Chrome/Chromium/Helium/Brave/Edge/Vivaldi/Opera/
// Firefox/Safari, on macOS/Linux/Windows) for cached image bytes whose SHA-256 matches
// one of the still-missing images. Matching images are saved and zipped for upload at
// /save-journal-images on Half Life. No network access; writes only when matches are found.
package main

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math"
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
		help bool
		maxSizeMB float64
		media, noTUI bool
		out string
	}
)

const usage = `Half Life journal image recovery – find pictures the upload incident lost, in your browser cache.

Usage:
  find-missing-journal-images
  find-missing-journal-images --media          also scan Desktop/Downloads/Documents/Pictures/Movies
  find-missing-journal-images --extra <path>   also scan a custom folder or file (repeatable)
  find-missing-journal-images --out <folder>   where to save matches and the zip (default ~/lost-journal-matches)

Advanced options:
  --hashes <file>        use a custom hash list (JSON)
  --max-size-mb <n>      skip files larger than n MB (default 100)
  --no-tui               use plain text output instead of the interactive display

Matches are saved as <hash>.<ext> with matches.json, then zipped automatically.
Upload the printed .zip file at /save-journal-images on Half Life. The tool itself makes no network requests.
`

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
	var raw []byte

	if overridePath != "" {
		var err error

		raw, err = os.ReadFile(overridePath)
		if err != nil {
			return nil, fmt.Errorf("could not read hash list from %s: %w", overridePath, err)
		}
	} else {
		compressed, err := base64.StdEncoding.DecodeString(payload)
		if err != nil {
			return nil, fmt.Errorf("could not read hash list: %w", err)
		}

		gz, err := gzip.NewReader(bytes.NewReader(compressed))
		if err != nil {
			return nil, fmt.Errorf("could not read hash list: %w", err)
		}

		raw, err = io.ReadAll(gz)
		if err != nil {
			return nil, fmt.Errorf("could not read hash list: %w", err)
		}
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
		return nil, fmt.Errorf("the hash list is not in the expected format.")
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

func parseArgs(argv []string) (*options, error) {
	home, _ := os.UserHomeDir()
	opts := &options{
		extras: []string{},
		maxSizeMB: 100,
		out: filepath.Join(home, "lost-journal-matches"),
	}

	for i := 0; i < len(argv); i++ {
		if arg := argv[i]; arg == "--help" || arg == "-h" {
			opts.help = true
		} else if arg == "--media" {
			opts.media = true
		} else if arg == "--no-tui" {
			opts.noTUI = true
		} else if arg == "--extra" || arg == "--out" || arg == "--hashes" || arg == "--max-size-mb" {
			if i+1 >= len(argv) || argv[i+1] == "" {
				return opts, fmt.Errorf("%s needs a value", arg)
			}

			i++
			value := argv[i]
			abs := value

			if resolved, err := filepath.Abs(value); err == nil {
				abs = resolved
			}

			switch arg {
			case "--extra":
				opts.extras = append(opts.extras, abs)
			case "--out":
				opts.out = abs
			case "--hashes":
				opts.hashFile = abs
			case "--max-size-mb":
				parsed, err := strconv.ParseFloat(value, 64)
				if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) || parsed <= 0 {
					return opts, fmt.Errorf("--max-size-mb must be a positive number, got %q", value)
				}

				opts.maxSizeMB = parsed
			}
		} else if strings.HasPrefix(arg, "-") {
			return opts, fmt.Errorf("unknown option: %s", arg)
		} else {
			abs := arg

			if resolved, err := filepath.Abs(arg); err == nil {
				abs = resolved
			}

			opts.extras = append(opts.extras, abs)
		}
	}

	return opts, nil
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
		fmt.Println("If your browser cache is in a non-standard place, run again with --extra <path>, or --media to also scan Downloads/Pictures/Desktop/Documents.")

		return 0
	}

	zipPath, err := saveMatches(opts.out, s.order)
	if err != nil {
		fmt.Printf("\nError: could not save recovered files to %s: %v\n", opts.out, err)
		fmt.Println("Try a different output folder with --out <folder>.")

		return 1
	}

	fmt.Printf("\nFound %d matching image%s! Saved to %s\n", len(s.order), plural(len(s.order)), opts.out)
	fmt.Printf("Created %s\n", zipPath)
	fmt.Println("Upload that zip at /save-journal-images on Half Life to put the pictures back.")

	return 0
}

func main() {
	opts, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		fmt.Fprintln(os.Stderr, "Run with --help to see usage.")
		os.Exit(1)
	}

	if opts.help {
		fmt.Print(usage)
		return
	}

	dirs, extraFiles, warnings := discover(opts)

	for _, warning := range warnings {
		fmt.Fprintln(os.Stderr, warning)
	}

	hashes, err := loadHashes(opts.hashFile)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}

	if len(dirs) == 0 && len(extraFiles) == 0 {
		fmt.Fprintln(os.Stderr, "No browser cache folders were found automatically.")
		fmt.Fprintln(os.Stderr, "If your browser keeps its cache in a custom place, run again with --extra <path> (folder or file).")
		fmt.Fprintln(os.Stderr, "You can also try --media to scan Downloads/Pictures/Desktop/Documents.")
		os.Exit(1)
	}

	if opts.noTUI || !isTerminal(os.Stdout) || !isTerminal(os.Stdin) {
		os.Exit(runPlain(opts, hashes, dirs, extraFiles))
	}

	os.Exit(runTUI(opts, hashes, dirs, extraFiles))
}
