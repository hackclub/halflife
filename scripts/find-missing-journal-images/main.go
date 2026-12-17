// Command find-missing-journal-images recovers Half Life journal images lost in the December 2026 upload sweep, from copies still sitting in a browser cache.
//
// It scans the local browser caches (Chrome/Chromium/Helium/Brave/Edge/Vivaldi/Opera/ Firefox/Safari, on macOS/Linux/Windows) for cached image bytes whose SHA-256 matches one of the still-missing images. Matching images are saved and zipped for upload at halflife.hackclub.com/save-journal-images. No network access; writes only when matches are found.
package main

import (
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
		maxSizeMB float64
		media bool
		out string
	}
)

var (
	buildDate string

	// loadHashes is the embedded missing-image list from hashes_data.go, plain and auditable;
	// there is no custom-list option any more.
	// version and buildDate are stamped at release time with -ldflags -X main.version=... -X main.buildDate=...
	version = "dev"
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

// formatBytes is a human size for display: bytes under a kilobyte, otherwise one decimal place.
func formatBytes(bytes int64) string {
	switch {
	case bytes < 1024:
		return fmt.Sprintf("%d B", bytes)
	case bytes < 1024*1024:
		return fmt.Sprintf("%.1f KB", float64(bytes)/1024)
	}

	return fmt.Sprintf("%.1f MB", float64(bytes)/(1024*1024))
}

func isTerminal(f *os.File) bool {
	return term.IsTerminal(int(f.Fd()))
}

func loadHashes() map[string]hashInfo {
	return embeddedHashes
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

	var picturesBytes int64

	for _, m := range s.order {
		picturesBytes += int64(m.Bytes)
	}

	var zipSize int64

	if st, serr := os.Stat(zipPath); serr == nil {
		zipSize = st.Size()
	}

	// Bold filepaths in plain output too, matching the display.
	fmt.Printf("\nFound %d matching image%s! Saved to \x1b[1m%s\x1b[0m (%s)\n", len(s.order), plural(len(s.order)), opts.out, formatBytes(picturesBytes))
	fmt.Printf("Created \x1b[1m%s\x1b[0m (%s)\n", zipPath, formatBytes(zipSize))
	fmt.Println("Upload that zip at https://halflife.hackclub.com/save-journal-images to put the pictures back.")

	return 0
}

func main() {
	// In a terminal the tool is interactive: an explanation, an options screen, then the
	// search. With no terminal (piped or redirected output) it runs plainly with defaults.
	if os.Getenv("TERM") != "dumb" && isTerminal(os.Stdin) && isTerminal(os.Stdout) {
		m := runTUI()
		if m.declinedExit {
			fmt.Println("No problem. Nothing was scanned or written – run this again any time.")
		}

		os.Exit(m.exitCode)
	}

	opts := defaultOptions()
	dirs, extraFiles, warnings := discover(opts)

	for _, warning := range warnings {
		fmt.Fprintln(os.Stderr, warning)
	}

	hashes := loadHashes()

	if len(dirs) == 0 && len(extraFiles) == 0 {
		fmt.Fprintln(os.Stderr, "No browser cache folders were found automatically.")
		os.Exit(1)
	}

	os.Exit(runPlain(opts, hashes, dirs, extraFiles))
}

func versionLabel() string {
	switch {
	case version == "dev":
		return "Development build"
	case buildDate != "":
		return fmt.Sprintf("Version %s · built %s", version, buildDate)
	}

	return "Version " + version
}
