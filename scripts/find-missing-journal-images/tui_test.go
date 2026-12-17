package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
)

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
		extraFiles: []string{"/tmp/one-file"},
	}

	m.initOptionInputs()

	return m
}

func TestDoneViewOffersMediaRescan(t *testing.T) {
	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}

	if view := m.View(); !strings.Contains(view, "Do you want to scan them too?") {
		t.Errorf("empty result should offer the media rescan:\n%s", view)
	}

	m.mediaIncluded = true

	if view := m.View(); strings.Contains(view, "Do you want to scan them too?") {
		t.Errorf("after a media rescan the offer should be gone:\n%s", view)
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

func TestOptionsNavigationAndToggles(t *testing.T) {
	m := testModel()
	m.state = stateOptions

	// The first row is the plain-output toggle: Space and arrows switch it.
	m.Update(tea.KeyMsg{
		Type: tea.KeyRunes,
		Runes: []rune{' '},
	})

	if !m.optPlain {
		t.Error("space on the plain row should toggle plain output on")
	}

	m.Update(keyOf(tea.KeyRight))

	if !m.optPlain {
		t.Error("right on the plain row should keep it on")
	}

	m.Update(keyOf(tea.KeyLeft))

	if m.optPlain {
		t.Error("left on the plain row should turn it off")
	}

	m.Update(keyOf(tea.KeyDown))

	if m.optCursor != optRowOut {
		t.Fatalf("cursor = %d, want output row after one down", m.optCursor)
	}

	for range 10 {
		m.Update(keyOf(tea.KeyDown))
	}

	if m.optCursor != optRowStart {
		t.Errorf("cursor should clamp at the start row, got %d", m.optCursor)
	}

	view := m.View()

	for _, want := range []string{"Search options", "Plain text output", "Save matches to", "Start looking"} {
		if !strings.Contains(view, want) {
			t.Errorf("options view missing %q:\n%s", want, view)
		}
	}

	if strings.Contains(view, "Also scan Desktop") {
		t.Errorf("personal folders should not be an options toggle any more:\n%s", view)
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
	m.extraFiles = nil
	_, cmd := m.Update(tea.KeyMsg{
		Type: tea.KeyEnter,
	})

	if m.state != stateScanning {
		t.Fatalf("state = %v, want scanning after confirming Yes", m.state)
	}

	if !m.mediaIncluded {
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

	_, quitCmd := decliner.Update(tea.KeyMsg{
		Type: tea.KeyEnter,
	})
	if quitCmd == nil {
		t.Fatal("confirming No should quit")
	}

	if _, ok := quitCmd().(tea.QuitMsg); !ok {
		t.Error("confirming No should produce a quit message")
	}

	if decliner.state != stateDone || decliner.mediaIncluded {
		t.Errorf("declining should stay done without rescanning (state %v, mediaIncluded %v)", decliner.state, decliner.mediaIncluded)
	}
}

func TestStartFromOptionsResolvesAndPlain(t *testing.T) {
	home := t.TempDir()

	t.Setenv("HOME", home)

	if err := os.MkdirAll(filepath.Join(home, "Downloads"), 0o755); err != nil {
		t.Fatal(err)
	}

	m := testModel()
	m.state = stateOptions

	m.optExtras.SetValue(filepath.Join(home, "Downloads"))

	cmd := m.startFromOptions()

	if m.state != stateScanning {
		t.Fatalf("state = %v, want scanning", m.state)
	}

	if cmd == nil {
		t.Fatal("starting should return the scan command")
	}

	var found bool

	for _, d := range m.resolvedDirs {
		if d == filepath.Join(home, "Downloads") {
			found = true
		}
	}

	if !found {
		t.Errorf("extra folder was not resolved: %v", m.resolvedDirs)
	}

	if len(m.resolvedHashes) != len(embeddedHashes) {
		t.Errorf("resolved hashes = %d, want the embedded %d", len(m.resolvedHashes), len(embeddedHashes))
	}

	plain := testModel()
	plain.state = stateOptions

	plain.optExtras.SetValue(filepath.Join(home, "Downloads"))

	plain.optPlain = true
	cmd = plain.startFromOptions()

	if !plain.plainRequested {
		t.Fatal("plain output choice should request a plain run")
	}

	if cmd == nil {
		t.Fatal("plain start should return the quit command")
	}

	if _, ok := cmd().(tea.QuitMsg); !ok {
		t.Error("plain start should quit the display so main can run plainly")
	}
}
