package main

import (
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/spinner"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
)

type (
	matchFoundMsg struct {
		match *match
	}

	progressMsg struct {
		stats scanStats
	}

	saveFinishedMsg struct {
		zipPath string
		err error
	}

	scanFinishedMsg struct{}

	scanningMsg struct {
		path string
	}

	tickMsg struct {
		at time.Time
	}

	tuiState int

	tuiModel struct {
		opts *options
		hashes map[string]hashInfo
		dirs, extraFiles []string
		scanner *scanner
		program *tea.Program
		spinner spinner.Model
		state tuiState
		width, height int
		current string
		stats scanStats
		found []*match
		started time.Time
		elapsed time.Duration
		cancelled bool
		zipPath string
		saveErr error
		exitCode int
		mediaIncluded, mediaDeclined, introDeclined bool
	}
)

const (
	stateIntro tuiState = iota
	stateScanning
	stateSaving
	stateDone
)

// The interactive display, used when the tool runs in a real terminal. The scan itself is the same code the plain output uses; this only turns its callbacks into a living screen: where it is looking, what it has covered, and every picture as it is found.

// The palette is picked for a dark terminal background: every colour below clears
// comfortably against black, where the old programme purples and navy did not.
var (
	titleStyle = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#FFFFFF"))
	okStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("#35D99A"))
	dimStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("#7FB3D5"))
	boldStyle = lipgloss.NewStyle().Bold(true)
	accentStyle = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#C9A7EB"))
	warnStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("#F2B33D"))
	errorStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("#FF6B6B"))
	projectName = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#F6C63F"))
	chosenStyle = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#FFFFFF")).Background(lipgloss.Color("#7B519B"))
)

// confirmChoice renders one side of the proceed yes/no question, in a violet block when it is the side the arrows are on.
func confirmChoice(label string, selected bool) string {
	var cb strings.Builder

	fmt.Fprintf(&cb, " %s ", label)

	if selected {
		return chosenStyle.Render(cb.String())
	}

	return dimStyle.Render(cb.String())
}

func formatElapsed(d time.Duration) string {
	secs := int(d.Seconds())

	var sb strings.Builder

	if secs < 60 {
		fmt.Fprintf(&sb, "%ds", secs)
	} else {
		fmt.Fprintf(&sb, "%dm %02ds", secs/60, secs%60)
	}

	return sb.String()
}

func runTUI(opts *options, hashes map[string]hashInfo, dirs, extraFiles []string) int {
	s := newScanner(opts, hashes)
	m := &tuiModel{
		opts: opts,
		hashes: hashes,
		dirs: dirs,
		extraFiles: extraFiles,
		scanner: s,
		mediaIncluded: opts.media,
	}
	m.spinner = spinner.New(spinner.WithSpinner(spinner.Dot))
	m.spinner.Style = lipgloss.NewStyle().Foreground(lipgloss.Color("#C9A7EB"))
	p := tea.NewProgram(m)
	m.program = p

	final, err := p.Run()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Could not start the interactive display: %v\n", err)
		return 1
	}

	if fm, ok := final.(*tuiModel); ok {
		return fm.exitCode
	}

	return 0
}

func tailPath(path string, width int) string {
	runes := []rune(path)
	if len(runes) <= width {
		return path
	}

	if width <= 1 {
		return "…"
	}

	return "…" + string(runes[len(runes)-width+1:])
}

func (m *tuiModel) Init() tea.Cmd {
	// Nothing is scanned until the maker confirms on the intro screen.
	return m.spinner.Tick
}

func (m *tuiModel) contentWidth() int {
	w := m.width
	if w <= 0 {
		w = 72
	}

	if w > 88 {
		w = 88
	}

	if w < 24 {
		w = 24
	}

	return w
}

func (m *tuiModel) foundLine(mt *match) string {
	projects := strings.Join(mt.Projects, ", ")
	if projects == "" {
		projects = "unknown project"
	}

	short := mt.Hash
	if len(short) > 12 {
		short = short[:12]
	}

	var line strings.Builder

	line.WriteString(okStyle.Render("✓ "))
	line.WriteString(projectName.Render(projects))

	var suffix strings.Builder

	fmt.Fprintf(&suffix, " — %s.%s", short, mt.Ext)
	line.WriteString(dimStyle.Render(suffix.String()))

	return line.String()
}

// introView is the confirmation screen: what the tool will touch, and what it will never touch, before a single file is read. Nothing scans until the maker says go.
func (m *tuiModel) introView() string {
	var b strings.Builder

	b.WriteString("\n")
	b.WriteString("Some Half Life journal pictures were lost when the website had an upload accident in December. Your browser may still hold a copy of each one in its cache – this tool goes looking for them and zips up anything it finds, ready to upload back at https://halflife.hackclub.com/save-journal-images.\n\n")
	fmt.Fprintf(&b, "%s\n", accentStyle.Render("What this tool does"))
	b.WriteString("• Opens your browsers' cache folders (Chrome, Chromium, Helium, Brave, Edge, Vivaldi, Opera, Firefox and Safari), plus any folders you name with --extra or --media.\n")
	b.WriteString("• Reads those cache files and checks each picture-shaped chunk against the fingerprints (SHA-256 hashes) of the missing pictures.\n")
	b.WriteString("• Writes any matches it finds to your output folder (below) – the pictures plus a zip file for uploading to Half Life. That is all it writes.\n\n")
	fmt.Fprintf(&b, "%s\n", accentStyle.Render("What it does not do"))
	b.WriteString("• No network access: nothing is uploaded or sent anywhere by this tool.\n")
	b.WriteString("• It does not read your passwords, cookies, browsing history, messages or documents – only browser cache files, plus folders you explicitly pass with --extra or --media.\n")
	b.WriteString("• It does not change or delete anything in your browser: reading only.\n")
	b.WriteString("• If it finds nothing, it writes nothing.\n\n")

	var folders strings.Builder

	fmt.Fprintf(&folders, "It will look in %d folders to start with.", len(m.dirs))

	if m.opts.media {
		folders.WriteString(" That includes your Desktop, Downloads, Documents, Pictures and Movies, because you passed --media.")
	}

	if len(m.extraFiles) > 0 {
		fmt.Fprintf(&folders, " Plus %d file%s you passed with --extra.", len(m.extraFiles), plural(len(m.extraFiles)))
	}

	fmt.Fprintf(&folders, " Matches will be saved to %s.", m.opts.out)
	fmt.Fprintf(&b, "%s\n\n", dimStyle.Render(folders.String()))
	b.WriteString(boldStyle.Render("Do you want to proceed?"))
	b.WriteString("  ")
	b.WriteString(confirmChoice("Yes", !m.introDeclined))
	b.WriteString("   ")
	b.WriteString(confirmChoice("No", m.introDeclined))
	b.WriteString("\n")
	fmt.Fprintf(&b, "%s\n", dimStyle.Render("← → to choose, Enter to confirm"))

	return b.String()
}

func (m *tuiModel) listBudget() int {
	if m.height <= 0 {
		return 8
	}

	budget := max(m.height-16, 4)

	return budget
}

func (m *tuiModel) doneView(w int) string {
	var b strings.Builder

	if m.saveErr != nil {
		fmt.Fprintf(&b, "%s\n\n", errorStyle.Bold(true).Render("Could not save the recovered files"))
		fmt.Fprintf(&b, "Saving to %s failed: %v\n", m.opts.out, m.saveErr)
		fmt.Fprintf(&b, "%s\n\n", dimStyle.Render("Try a different output folder with --out <folder>."))
		b.WriteString(dimStyle.Render("Press Enter to finish."))

		return b.String()
	}

	for _, line := range summarise(m.stats, m.elapsed, m.opts.maxSizeMB) {
		fmt.Fprintf(&b, "%s\n", dimStyle.Render(strings.TrimSpace(line)))
	}

	b.WriteString("\n")

	if m.cancelled {
		fmt.Fprintf(&b, "%s\n\n", warnStyle.Render("Stopped early, as requested."))
	}

	if len(m.found) == 0 {
		b.WriteString(boldStyle.Render("No matching cached images were found. "))
		b.WriteString("Nothing was written.\n\n")

		if !m.mediaIncluded {
			b.WriteString("Your pictures might still be sitting in your personal folders instead.\n\n")
			b.WriteString(boldStyle.Render("Do you want to scan them too?"))
			b.WriteString("  ")
			b.WriteString(confirmChoice("Yes", !m.mediaDeclined))
			b.WriteString("   ")
			b.WriteString(confirmChoice("No", m.mediaDeclined))
			b.WriteString("\n")
			fmt.Fprintf(&b, "%s\n\n", dimStyle.Render("← → to choose, Enter to confirm"))
		}

		b.WriteString("If your browser keeps its cache somewhere unusual, run again with --extra <path>.\n")

		if m.mediaIncluded {
			b.WriteString("\n")
			b.WriteString(dimStyle.Render("Press Enter to finish."))
		}

		return b.String()
	}

	noun := "images"

	if len(m.found) == 1 {
		noun = "image"
	}

	b.WriteString(okStyle.Bold(true).Render("✓ Found "))
	fmt.Fprintf(&b, "%d matching %s!\n\n", len(m.found), noun)

	budget := m.listBudget()

	var extra int

	shown := m.found
	if len(shown) > budget {
		extra = len(shown) - budget
		shown = shown[:budget]
	}

	for _, mt := range shown {
		b.WriteString("  ")
		b.WriteString(m.foundLine(mt))
		b.WriteString("\n")
	}

	if extra > 0 {
		var more strings.Builder

		fmt.Fprintf(&more, "  …and %d more in the zip", extra)
		fmt.Fprintf(&b, "%s\n", dimStyle.Render(more.String()))
	}

	b.WriteString("\n")
	fmt.Fprintf(&b, "Saved to %s\n", m.opts.out)
	fmt.Fprintf(&b, "Created %s\n\n", m.zipPath)
	b.WriteString(boldStyle.Render("Upload that zip at halflife.hackclub.com/save-journal-images"))
	b.WriteString(" to put the pictures back.\n")
	fmt.Fprintf(&b, "%s\n\n", okStyle.Render("Thank you – every picture back helps someone's journal tell the truth."))
	b.WriteString(dimStyle.Render("Press Enter to finish."))

	return b.String()
}

func (m *tuiModel) View() string {
	var b strings.Builder

	w := m.contentWidth()

	fmt.Fprintf(&b, "%s\n", titleStyle.Render("HALF LIFE JOURNAL IMAGE RECOVERY"))

	if m.state == stateIntro {
		b.WriteString(m.introView())
		return lipgloss.NewStyle().Padding(1, 2).Render(b.String())
	}

	var searching strings.Builder

	fmt.Fprintf(&searching, "Searching your browser caches for %d still-missing pictures…", len(m.hashes))
	fmt.Fprintf(&b, "%s\n\n", dimStyle.Render(searching.String()))

	switch m.state {
	case stateScanning:
		where := m.current
		if where == "" {
			where = "Starting…"
		}

		b.WriteString(m.spinner.View())
		b.WriteString(" Scanning ")
		b.WriteString(tailPath(where, w-12))
		b.WriteString("\n")
		fmt.Fprintf(&b, "Scanned %d files (%d MB) in %d folders • found %d • %s elapsed\n", m.stats.FilesScanned, m.stats.BytesScanned/1048576, m.stats.DirsScanned, len(m.found), formatElapsed(m.elapsed))

		if len(m.found) > 0 {
			b.WriteString("\n")
			b.WriteString(okStyle.Bold(true).Render("Found so far:"))
			b.WriteString("\n")

			budget := m.listBudget()

			var start int

			if len(m.found) > budget {
				start = len(m.found) - budget
			}

			for _, mt := range m.found[start:] {
				b.WriteString(m.foundLine(mt))
				b.WriteString("\n")
			}
		}

		if m.cancelled {
			fmt.Fprintf(&b, "%s\n", warnStyle.Render("\nStopping after this file – pictures found so far will still be saved."))
		} else {
			fmt.Fprintf(&b, "%s\n", dimStyle.Render("\nPress q to stop early (pictures found so far are still saved)."))
		}
	case stateSaving:
		b.WriteString(m.spinner.View())
		b.WriteString(" Saving your pictures and zipping them up…\n")
	case stateDone:
		b.WriteString(m.doneView(w))
	}

	return lipgloss.NewStyle().Padding(1, 2).Render(b.String())
}

func (m *tuiModel) saveCmd() tea.Msg {
	// Nothing found writes nothing, exactly as the plain run does.
	if len(m.scanner.order) == 0 {
		return saveFinishedMsg{}
	}

	zipPath, err := saveMatches(m.opts.out, m.scanner.order)

	return saveFinishedMsg{
		zipPath: zipPath,
		err: err,
	}
}

func (m *tuiModel) scanCmd() tea.Msg {
	m.scanner.onScanning = func(path string) {
		m.program.Send(scanningMsg{
			path: path,
		})
	}
	m.scanner.onMatch = func(mt *match) {
		m.program.Send(matchFoundMsg{
			match: mt,
		})
	}
	m.scanner.onProgress = func(st scanStats) {
		m.program.Send(progressMsg{
			stats: st,
		})
	}

	m.scanner.run(m.extraFiles, m.dirs)
	m.program.Send(scanFinishedMsg{})

	return nil
}

func (m *tuiModel) tickCmd() tea.Msg {
	time.Sleep(120 * time.Millisecond)

	return tickMsg{
		at: time.Now(),
	}
}

// startScanning begins the search after confirmation on the intro screen.
func (m *tuiModel) startScanning() tea.Cmd {
	m.state = stateScanning
	m.started = time.Now()
	m.elapsed = 0

	return tea.Batch(m.scanCmd, m.tickCmd)
}

// rescanMediaFolders widens an empty search to the personal folders (--media), keeping everything already scanned out of the second pass.
func (m *tuiModel) rescanMediaFolders() (tea.Cmd, bool) {
	c := &cacheDirs{
		dirs: append([]string{}, m.dirs...),
	}

	for _, p := range mediaFolderPaths() {
		c.add(p)
	}

	known := map[string]bool{}

	for _, d := range m.dirs {
		known[d] = true
	}

	var added bool

	for _, d := range c.dirs {
		if !known[d] {
			added = true
		}
	}

	if !added {
		return nil, false
	}

	m.dirs = c.dirs
	m.extraFiles = nil
	m.scanner = newScanner(m.opts, m.hashes)
	m.found = nil
	m.stats = scanStats{}
	m.current = ""
	m.cancelled = false
	m.zipPath = ""
	m.saveErr = nil
	m.exitCode = 0
	m.mediaIncluded = true
	m.mediaDeclined = false

	return m.startScanning(), true
}

func (m *tuiModel) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = msg.Width
		m.height = msg.Height
	case tickMsg:
		m.elapsed = time.Since(m.started)

		if m.state == stateScanning {
			return m, m.tickCmd
		}

		return m, nil
	case spinner.TickMsg:
		var cmd tea.Cmd

		m.spinner, cmd = m.spinner.Update(msg)

		return m, cmd
	case scanningMsg:
		m.current = msg.path
	case progressMsg:
		m.stats = msg.stats
	case matchFoundMsg:
		m.found = append(m.found, msg.match)
	case scanFinishedMsg:
		m.stats = m.scanner.stats
		m.elapsed = time.Since(m.started)
		m.state = stateSaving

		return m, m.saveCmd
	case saveFinishedMsg:
		m.state = stateDone
		m.zipPath = msg.zipPath
		m.saveErr = msg.err

		if msg.err != nil {
			m.exitCode = 1
		}
	case tea.KeyMsg:
		if m.state == stateIntro {
			switch msg.String() {
			case "left":
				m.introDeclined = false
			case "right":
				m.introDeclined = true
			case "enter":
				if m.introDeclined {
					return m, tea.Quit
				}

				return m, m.startScanning()
			case "ctrl+c", "esc":
				return m, tea.Quit
			}

			return m, nil
		}

		switch msg.String() {
		case "ctrl+c", "esc", "q":
			if m.state == stateScanning && !m.cancelled {
				m.cancelled = true

				m.scanner.cancelled.Store(true)

				return m, nil
			}

			if m.state == stateDone {
				return m, tea.Quit
			}
		case "left":
			if m.state == stateDone && len(m.found) == 0 && !m.mediaIncluded {
				m.mediaDeclined = false
			}
		case "right":
			if m.state == stateDone && len(m.found) == 0 && !m.mediaIncluded {
				m.mediaDeclined = true
			}
		case "enter":
			if m.state == stateDone {
				if len(m.found) == 0 && !m.mediaIncluded && !m.mediaDeclined {
					if cmd, ok := m.rescanMediaFolders(); ok {
						return m, cmd
					}
				}

				return m, tea.Quit
			}
		}
	}

	return m, nil
}
