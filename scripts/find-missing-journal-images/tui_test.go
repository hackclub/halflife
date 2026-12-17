package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	tea "github.com/charmbracelet/bubbletea"
)

func TestAbsPathStringExpandsTilde(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}

	if got := absPathString("~"); got != home {
		t.Errorf("absPathString(~) = %q, want %q", got, home)
	}

	if got := absPathString("~/some/folder"); got != filepath.Join(home, "some", "folder") {
		t.Errorf("absPathString(~/some/folder) = %q, want under %q", got, home)
	}

	if got := absPathString("/tmp/plain"); got != "/tmp/plain" {
		t.Errorf("absPathString(/tmp/plain) = %q, want unchanged", got)
	}
}

func TestForceStopSkipsScan(t *testing.T) {
	png := mustPNG(t)
	hash := shaHex(png)
	s := &scanner{
		hashes: map[string]hashInfo{
			hash: {
				E: "png",
				P: []string{"Bench"},
			},
		},
		maxBytes: 100 * 1024 * 1024,
		outDir: t.TempDir(),
		matches: map[string]*match{},
	}

	s.forceStop.Store(true)
	s.scanBuffer(png, "cachefile")

	if len(s.order) != 0 {
		t.Errorf("force-stopped scanbuffer found %d matches, want 0", len(s.order))
	}
}

func TestParseExtrasValue(t *testing.T) {
	got := parseExtrasValue("~/a; /tmp/b ; ;")
	if len(got) != 2 {
		t.Fatalf("got %v, want 2 paths", got)
	}

	if got[1] != "/tmp/b" {
		t.Errorf("second path = %q, want /tmp/b", got[1])
	}
}

func keyOf(kind tea.KeyType) tea.KeyMsg {
	return tea.KeyMsg{
		Type: kind,
	}
}

func testModel() *tuiModel {
	opts := &options{
		maxSizeMB: 100,
		out: "/tmp/recovery-out",
	}
	m := &tuiModel{
		opts: opts,
		hashes: map[string]hashInfo{
			"a": {
				E: "png",
				P: []string{"P"},
			},
		},
		scanner: newScanner(opts, map[string]hashInfo{}),
		state: stateIntro,
		width: 100,
		height: 40,
		dirs: []string{"/tmp/cache-a", "/tmp/cache-b"},
	}

	m.initOptionInputs()

	return m
}

func TestCleanupOfferAfterSave(t *testing.T) {
	out := t.TempDir()

	if err := os.WriteFile(filepath.Join(out, "x.png"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}
	m.personalDone = true
	m.extrasDone = true
	m.opts.out = out
	m.zipPath = out + ".zip"
	m.found = []*match{
		{
			Hash: strings.Repeat("a", 64),
			Ext: "png",
			Projects: []string{"PixxCraft"},
		},
	}

	if view := m.View(); !strings.Contains(view, "remove the unzipped folder now?") {
		t.Errorf("after saving, the unzipped-folder cleanup should be offered:\n%s", view)
	}

	if !m.promptingCleanup() {
		t.Fatal("promptingCleanup should be true after a save with finds")
	}

	// Default is No: Enter finishes without removing anything.
	_, quitCmd := m.Update(keyOf(tea.KeyEnter))
	if quitCmd == nil {
		t.Fatal("confirming No at the cleanup prompt should quit")
	}

	if _, ok := quitCmd().(tea.QuitMsg); !ok {
		t.Error("confirming No at the cleanup prompt should produce a quit message")
	}

	if _, err := os.Stat(out); err != nil {
		t.Errorf("declining cleanup removed the folder anyway: %v", err)
	}

	// Choosing Yes removes the unzipped folder and says so.
	m.Update(keyOf(tea.KeyLeft))
	m.Update(keyOf(tea.KeyEnter))

	if !m.cleanupDone || !m.removedFolder {
		t.Errorf("cleanupDone = %v, removedFolder = %v, want both true", m.cleanupDone, m.removedFolder)
	}

	if _, err := os.Stat(out); !os.IsNotExist(err) {
		t.Errorf("unzipped folder still exists after choosing Yes: %v", err)
	}

	if view := m.View(); !strings.Contains(view, "Removed the unzipped folder.") {
		t.Errorf("after removal the screen should say so:\n%s", view)
	}
}

func TestDoneViewCelebratesFoundImages(t *testing.T) {
	m := testModel()
	m.state = stateDone
	m.found = []*match{
		{
			Hash: strings.Repeat("a", 64),
			Ext: "png",
			Projects: []string{"PixxCraft"},
		},
	}

	if view := m.View(); !strings.Contains(view, "Thank you for helping to save Half Life!") {
		t.Errorf("finding images should show the thank-you celebration:\n%s", view)
	}

	m.found = nil

	if view := m.View(); strings.Contains(view, "Thank you for helping to save Half Life!") {
		t.Errorf("finding nothing should not show the celebration:\n%s", view)
	}
}

func TestDoneViewExtrasOffer(t *testing.T) {
	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}
	m.personalDone = true

	if view := m.View(); !strings.Contains(view, "also scan a folder or file of your choice?") {
		t.Errorf("exhausted caches and personal folders should offer one folder or file of choice:\n%s", view)
	}

	if !m.promptingExtras() {
		t.Error("promptingExtras should be true before the extras offer is answered")
	}

	m.extrasDone = true

	if view := m.View(); strings.Contains(view, "also scan a folder or file of your choice?") {
		t.Errorf("after the extras pass the offer should be gone:\n%s", view)
	}

	if !strings.Contains(m.View(), "Press Enter to finish.") {
		t.Error("after the extras pass only finishing should remain")
	}
}

func TestDoneViewOffersMediaRescan(t *testing.T) {
	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}

	if view := m.View(); !strings.Contains(view, "Do you want to scan them too?") {
		t.Errorf("empty result should offer the media rescan:\n%s", view)
	}

	m.personalDone = true

	if view := m.View(); strings.Contains(view, "Do you want to scan them too?") {
		t.Errorf("after a media rescan the offer should be gone:\n%s", view)
	}
}

func TestDoneViewShowsSizes(t *testing.T) {
	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}
	m.personalDone = true
	m.extrasDone = true
	m.cleanupDone = true
	m.zipPath = "/tmp/out.zip"
	m.zipSize = 4096
	m.found = []*match{
		{
			Bytes: 2048,
			Hash: strings.Repeat("a", 64),
			Ext: "png",
			Projects: []string{"PixxCraft"},
		},
	}
	view := m.View()

	for _, want := range []string{"(2.0 KB)", "(1 picture, 2.0 KB)", "(4.0 KB)"} {
		if !strings.Contains(view, want) {
			t.Errorf("done view missing size %q:\n%s", want, view)
		}
	}
}

func TestExtrasInputSubmit(t *testing.T) {
	dir := t.TempDir()
	m := testModel()
	m.state = stateExtras
	m.personalDone = true
	m.extrasDone = false
	m.dirs = []string{"/tmp/cache-a"}

	m.extraInput.SetValue(dir)
	m.Update(keyOf(tea.KeyEnter))

	if m.state != stateScanning {
		t.Fatalf("state = %v, want scanning after submitting a folder", m.state)
	}

	if !m.extrasDone {
		t.Error("submitting should mark the extras pass done")
	}

	var found bool

	for _, d := range m.scanDirs {
		if d == dir {
			found = true
		}
	}

	if !found {
		t.Errorf("chosen folder not queued for scanning: %v", m.scanDirs)
	}

	missing := testModel()
	missing.state = stateExtras
	missing.personalDone = true

	missing.extraInput.SetValue("/nonexistent-recovery-test/path")
	missing.Update(keyOf(tea.KeyEnter))

	if missing.state != stateExtras || missing.extraError == "" {
		t.Errorf("missing path should stay on the input with an error (state %v, error %q)", missing.state, missing.extraError)
	}
}

func TestFoundStillOffersLaterStages(t *testing.T) {
	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}
	m.found = []*match{
		{
			Hash: strings.Repeat("a", 64),
			Ext: "png",
			Projects: []string{"PixxCraft"},
		},
	}
	view := m.View()

	if !strings.Contains(view, "We could also search your personal folders") {
		t.Errorf("finding images in caches should still offer personal folders:\n%s", view)
	}

	if !strings.Contains(view, "Thank you for helping to save Half Life!") {
		t.Errorf("finding images should show the celebration:\n%s", view)
	}

	if strings.Contains(view, "Saved to") {
		t.Errorf("nothing should be saved before the later stages are answered:\n%s", view)
	}

	m.personalDone = true

	if view := m.View(); !strings.Contains(view, "also scan a folder or file of your choice?") {
		t.Errorf("after personal folders the extras offer should appear even with finds:\n%s", view)
	}

	m.extrasDone = true

	if view := m.View(); !strings.Contains(view, "Saved to") {
		t.Errorf("after every stage the saved lines should appear:\n%s", view)
	}

	if strings.Contains(m.View(), "tell the truth") {
		t.Error("the old thank-you line should be gone")
	}
}

func TestIntroConfirmation(t *testing.T) {
	m := testModel()

	m.Update(tea.KeyMsg{
		Type: tea.KeyEnter,
	})

	if m.state != stateOptions {
		t.Errorf("after confirming Yes state = %v, want options", m.state)
	}

	if !m.started.IsZero() {
		t.Error("nothing should be stamped as started before the options are confirmed")
	}

	quitter := testModel()

	quitter.Update(tea.KeyMsg{
		Type: tea.KeyRight,
	})

	if !quitter.introDeclined {
		t.Fatal("right arrow should move the choice to No")
	}

	quitter.Update(tea.KeyMsg{
		Type: tea.KeyLeft,
	})

	if quitter.introDeclined {
		t.Fatal("left arrow should move the choice back to Yes")
	}

	quitter.Update(tea.KeyMsg{
		Type: tea.KeyRight,
	})

	_, quitCmd := quitter.Update(tea.KeyMsg{
		Type: tea.KeyEnter,
	})
	if quitCmd == nil {
		t.Fatal("confirming No on the intro screen should quit")
	}

	if _, ok := quitCmd().(tea.QuitMsg); !ok {
		t.Error("confirming No should produce a quit message")
	}

	if quitter.state != stateIntro {
		t.Errorf("quitting the intro should not start scanning (state %v)", quitter.state)
	}

	if !quitter.declinedExit {
		t.Error("choosing No at the intro should mark a declined exit")
	}
}

func TestIntroShowsVersion(t *testing.T) {
	oldVersion, oldDate := version, buildDate

	defer func() {
		version, buildDate = oldVersion, oldDate
	}()

	version, buildDate = "recovery-v1.2.3", "2026-12-17"

	if view := testModel().View(); !strings.Contains(view, "recovery-v1.2.3") || !strings.Contains(view, "2026-12-17") {
		t.Errorf("intro should show the version stamp:\n%s", view)
	}
}

func TestIntroViewExplainsAndAsks(t *testing.T) {
	view := testModel().View()

	for _, want := range []string{
		"HALF LIFE JOURNAL IMAGE RECOVERY",
		"What this tool does",
		"What it does not do",
		"No network access",
		"passwords, cookies, browsing history",
		"Do you want to proceed?",
		"Yes",
		"No",
		"← → to choose, Enter to confirm",
		"/tmp/recovery-out",
	} {
		if !strings.Contains(view, want) {
			t.Errorf("intro view missing %q:\n%s", want, view)
		}
	}
}

func TestOptionsNavigation(t *testing.T) {
	m := testModel()
	m.state = stateOptions

	if m.optCursor != optRowOut {
		t.Fatalf("cursor = %d, want output row first", m.optCursor)
	}

	m.Update(keyOf(tea.KeyDown))

	if m.optCursor != optRowMaxSize {
		t.Fatalf("cursor = %d, want max-size row after one down", m.optCursor)
	}

	for range 10 {
		m.Update(keyOf(tea.KeyDown))
	}

	if m.optCursor != optRowStart {
		t.Errorf("cursor should clamp at the start row, got %d", m.optCursor)
	}

	view := m.View()

	for _, want := range []string{"Search options", "Save matches to", "Start looking"} {
		if !strings.Contains(view, want) {
			t.Errorf("options view missing %q:\n%s", want, view)
		}
	}

	for _, gone := range []string{"Plain text output", "Custom hash list", "Also scan these folders", "Space to switch"} {
		if strings.Contains(view, gone) {
			t.Errorf("options view should no longer offer %q:\n%s", gone, view)
		}
	}
}

func TestOptionsTextEditAndStartValidation(t *testing.T) {
	m := testModel()
	m.state = stateOptions
	m.optCursor = optRowMaxSize

	m.Update(keyOf(tea.KeyEnter))

	if !m.editing {
		t.Fatal("Enter on a text row should start editing")
	}

	for range 3 {
		m.Update(tea.KeyMsg{
			Type: tea.KeyBackspace,
		})
	}

	for _, r := range "abc" {
		m.Update(tea.KeyMsg{
			Type: tea.KeyRunes,
			Runes: []rune{r},
		})
	}

	m.Update(keyOf(tea.KeyEnter))

	if m.editing || m.optMax.Value() != "abc" {
		t.Fatalf("editing = %v, value = %q, want committed abc", m.editing, m.optMax.Value())
	}

	m.optCursor = optRowStart

	m.Update(keyOf(tea.KeyEnter))

	if m.state != stateOptions || m.optionError == "" {
		t.Errorf("bad size should stay on options with an error (state %v, error %q)", m.state, m.optionError)
	}
}

func TestRescanMediaPrompt(t *testing.T) {
	home := t.TempDir()

	t.Setenv("HOME", home)

	if err := os.MkdirAll(filepath.Join(home, "Downloads"), 0o755); err != nil {
		t.Fatal(err)
	}

	// The default choice is Yes: Enter rescans including the personal folders.
	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}
	m.dirs = []string{filepath.Join(home, "some-cache")}
	_, cmd := m.Update(tea.KeyMsg{
		Type: tea.KeyEnter,
	})

	if m.state != stateScanning {
		t.Fatalf("state = %v, want scanning after confirming Yes", m.state)
	}

	if !m.personalDone {
		t.Error("media should count as included after the rescan")
	}

	var found bool

	for _, d := range m.dirs {
		if d == filepath.Join(home, "Downloads") {
			found = true
		}
	}

	if !found {
		t.Errorf("Downloads was not added to the rescan folders: %v", m.dirs)
	}

	if cmd == nil {
		t.Error("rescan should return the scan command")
	}

	// Choosing No finishes instead of rescanning.
	decliner := testModel()
	decliner.state = stateDone
	decliner.hashes = map[string]hashInfo{}
	decliner.dirs = []string{filepath.Join(home, "some-cache")}

	decliner.Update(tea.KeyMsg{
		Type: tea.KeyRight,
	})

	if !decliner.mediaDeclined {
		t.Fatal("right arrow should move the rescan choice to No")
	}

	decliner.Update(tea.KeyMsg{
		Type: tea.KeyEnter,
	})

	if decliner.state != stateDone || !decliner.personalDone {
		t.Errorf("declining personal folders should advance to the extras offer (state %v, personalDone %v)", decliner.state, decliner.personalDone)
	}

	if decliner.declinedExit {
		t.Error("declining personal folders should not be a declined exit")
	}

	decliner.Update(tea.KeyMsg{
		Type: tea.KeyRight,
	})
	decliner.Update(tea.KeyMsg{
		Type: tea.KeyEnter,
	})

	if decliner.state != stateSaving {
		t.Errorf("declining the extras offer should save and finish (state %v)", decliner.state)
	}
}

func TestSecondEscForceStops(t *testing.T) {
	m := testModel()
	m.state = stateScanning
	m.cancelled = true

	m.Update(keyOf(tea.KeyEscape))

	if !m.forceStopped {
		t.Error("second Esc should mark the model force-stopped")
	}

	if !m.scanner.forceStop.Load() {
		t.Error("second Esc should signal the scanner to force-stop")
	}
}

func TestStartFromOptionsResolves(t *testing.T) {
	home := t.TempDir()

	t.Setenv("HOME", home)

	cacheDir := filepath.Join(home, ".cache", "google-chrome")

	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		t.Fatal(err)
	}

	m := testModel()
	m.state = stateOptions
	cmd := m.startFromOptions()

	if m.state != stateScanning {
		t.Fatalf("state = %v, want scanning", m.state)
	}

	if cmd == nil {
		t.Fatal("starting should return the scan command")
	}

	var found bool

	for _, d := range m.dirs {
		if d == cacheDir {
			found = true
		}
	}

	if !found {
		t.Errorf("browser cache folder was not resolved: %v", m.dirs)
	}

	if len(m.hashes) != len(embeddedHashes) {
		t.Errorf("resolved hashes = %d, want the embedded %d", len(m.hashes), len(embeddedHashes))
	}
}

func TestStatsNeverGoDown(t *testing.T) {
	m := testModel()
	m.stats = scanStats{
		BytesScanned: 4096,
		FilesScanned: 100,
	}

	// A stale stage-local snapshot arriving late must not drop the count.
	m.Update(progressMsg{
		stats: scanStats{
			BytesScanned: 512,
			FilesScanned: 10,
		},
	})

	if m.stats.FilesScanned != 100 {
		t.Errorf("after stale progressMsg stats = %d files, want still 100", m.stats.FilesScanned)
	}

	m.Update(progressMsg{
		stats: scanStats{
			BytesScanned: 8192,
			FilesScanned: 150,
		},
	})

	if m.stats.FilesScanned != 150 {
		t.Errorf("after fresh progressMsg stats = %d files, want 150", m.stats.FilesScanned)
	}
}

func TestTickPollsScannerStats(t *testing.T) {
	m := testModel()
	m.state = stateScanning
	m.started = time.Now()

	m.scanner.mu.Lock()

	m.scanner.stats.FilesScanned = 42
	m.scanner.stats.BytesScanned = 4096

	m.scanner.mu.Unlock()
	m.Update(tickMsg{
		at: time.Now(),
	})

	if m.stats.FilesScanned != 42 || m.stats.BytesScanned != 4096 {
		t.Errorf("after a tick stats = %+v, want the scanner's 42 files / 4096 bytes", m.stats)
	}
}
