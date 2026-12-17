package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
)

func testModel() *tuiModel {
	opts := &options{
		maxSizeMB: 100,
		out: "/tmp/recovery-out",
	}

	return &tuiModel{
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
}

func TestDoneViewOffersMediaRescan(t *testing.T) {
	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}

	if view := m.View(); !strings.Contains(view, "Press m to rescan including") {
		t.Errorf("empty result should offer the media rescan:\n%s", view)
	}

	m.mediaIncluded = true

	if view := m.View(); strings.Contains(view, "Press m to rescan including") {
		t.Errorf("after a media rescan the offer should be gone:\n%s", view)
	}
}

func TestIntroConfirmation(t *testing.T) {
	m := testModel()
	_, cmd := m.Update(tea.KeyMsg{
		Type: tea.KeyEnter,
	})

	if m.state != stateScanning {
		t.Errorf("after Enter state = %v, want scanning", m.state)
	}

	if cmd == nil {
		t.Error("confirming should start the scan command")
	}

	if m.started.IsZero() {
		t.Error("confirming should stamp the start time")
	}

	quitter := testModel()
	_, quitCmd := quitter.Update(tea.KeyMsg{
		Type: tea.KeyRunes,
		Runes: []rune{'q'},
	})

	if quitCmd == nil {
		t.Fatal("q on the intro screen should quit")
	}

	if _, ok := quitCmd().(tea.QuitMsg); !ok {
		t.Error("q on the intro screen should produce a quit message")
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
		"Press Enter to start looking",
		"/tmp/recovery-out",
	} {
		if !strings.Contains(view, want) {
			t.Errorf("intro view missing %q:\n%s", want, view)
		}
	}
}

func TestRescanMediaKey(t *testing.T) {
	home := t.TempDir()

	t.Setenv("HOME", home)

	if err := os.MkdirAll(filepath.Join(home, "Downloads"), 0o755); err != nil {
		t.Fatal(err)
	}

	m := testModel()
	m.state = stateDone
	m.hashes = map[string]hashInfo{}
	m.dirs = []string{filepath.Join(home, "some-cache")}
	m.extraFiles = nil
	_, cmd := m.Update(tea.KeyMsg{
		Type: tea.KeyRunes,
		Runes: []rune{'m'},
	})

	if m.state != stateScanning {
		t.Fatalf("state = %v, want scanning after m", m.state)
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
}
