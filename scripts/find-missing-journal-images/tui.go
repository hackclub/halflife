package main

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/spinner"
	"github.com/charmbracelet/bubbles/textinput"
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
		zipSize int64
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
		dirs []string
		scanner *scanner
		program *tea.Program
		spinner spinner.Model
		state tuiState
		width, height int
		current string
		stats, baseStats scanStats
		found []*match
		started time.Time
		elapsed time.Duration
		cancelled bool
		zipPath string
		saveErr error
		zipSize int64
		exitCode int
		personalDone, mediaDeclined, introDeclined, extrasDone, extrasDeclined, declinedExit, forceStopped, cleanupDone, cleanupYes, removedFolder bool
		extraError, cleanupErr string
		scanDirs, scanFiles []string
		optCursor int
		editing bool
		optOut, optMax, extraInput textinput.Model
		optionError string
		optWarnings []string
	}
)

const (
	stateIntro tuiState = iota
	stateOptions
	stateScanning
	stateSaving
	stateDone
	stateExtras
)

// The options screen replaces the old command-line flags: everything the flags could
// set – personal folders, extra paths, output folder, hash list, size cap and plain
// output – is chosen here, interactively, before the search starts.

const (
	optRowOut = iota
	optRowMaxSize
	optRowStart
	optRowCount
)

// The interactive display, used when the tool runs in a real terminal. The scan itself is the same code the plain output uses; this only turns its callbacks into a living screen: where it is looking, what it has covered, and every picture as it is found.

// The palette is picked for a dark terminal background: every colour below clears
// comfortably against black, where the old programme purples and navy did not.
var (
	titleStyle = lipgloss.NewStyle().Bold(true).Underline(true).Foreground(lipgloss.Color("#FFFFFF"))
	okStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("#35D99A"))
	dimStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("#7FB3D5"))
	parenStyle = lipgloss.NewStyle().Faint(true).Foreground(lipgloss.Color("#B0B5BC"))
	boldStyle = lipgloss.NewStyle().Bold(true)
	accentStyle = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#C9A7EB"))
	warnStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("#F2B33D"))
	errorStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("#FF6B6B"))
	projectName = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#F6C63F"))
	chosenStyle = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#FFFFFF")).Background(lipgloss.Color("#7B519B"))
	questionStyle = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#FFD60A"))
	linkStyle = lipgloss.NewStyle().Bold(true).Underline(true).Foreground(lipgloss.Color("#5EA9FF"))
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

// expandTilde turns a leading ~ (or ~/, ~\) into the home folder, the way shells do, so
// paths typed on the extras and output screens can use it.
func expandTilde(path string) string {
	if path != "~" && !strings.HasPrefix(path, "~/") && !strings.HasPrefix(path, "~\\") {
		return path
	}

	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return path
	}

	if path == "~" {
		return home
	}

	return filepath.Join(home, path[2:])
}

func absPathString(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return ""
	}

	trimmed = expandTilde(trimmed)

	if resolved, err := filepath.Abs(trimmed); err == nil {
		return resolved
	}

	return filepath.Clean(trimmed)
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

func newOptInput(value, placeholder string) textinput.Model {
	in := textinput.New()
	in.Placeholder = placeholder

	in.SetValue(value)

	in.CharLimit = 512
	in.Width = 44
	in.Prompt = ""

	return in
}

func parseExtrasValue(value string) (paths []string) {
	for _, part := range strings.Split(value, ";") {
		if p := absPathString(part); p != "" {
			paths = append(paths, p)
		}
	}

	return
}

// splitParen splits display text at its first parenthesised aside, head keeping its trailing space, so the aside can be rendered faint.
func splitParen(text string) (string, string, bool) {
	idx := strings.Index(text, " (")
	if idx < 0 {
		return text, "", false
	}

	return text[:idx+1], text[idx+1:], true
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

// extrasPending reports whether the folder-or-file-of-choice stage is still to come.
func (m *tuiModel) extrasPending() bool {
	return m.personalDone && !m.extrasDone
}

func (m *tuiModel) focusedInput() *textinput.Model {
	switch m.optCursor {
	case optRowOut:
		return &m.optOut
	case optRowMaxSize:
		return &m.optMax
	}

	return &m.optOut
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

	fmt.Fprintf(&suffix, " — %s.%s (%s)", short, mt.Ext, formatBytes(int64(mt.Bytes)))
	line.WriteString(dimStyle.Render(suffix.String()))

	return line.String()
}

func (m *tuiModel) initOptionInputs() {
	m.optOut = newOptInput(m.opts.out, "~/lost-journal-matches")
	m.extraInput = newOptInput("", "~/some/folder or file; separate several with ;")
	m.optMax = newOptInput("100", "100")
}

// runTUI drives the whole interactive flow – intro, options, search, results – and
// returns the final model so main can honour a plain-output request made on the options
// screen and read the exit code.
func runTUI() *tuiModel {
	opts := defaultOptions()
	m := &tuiModel{
		opts: opts,
		hashes: embeddedHashes,
	}

	m.initOptionInputs()

	m.spinner = spinner.New(spinner.WithSpinner(spinner.Dot))
	m.spinner.Style = lipgloss.NewStyle().Foreground(lipgloss.Color("#C9A7EB"))
	p := tea.NewProgram(m)
	m.program = p

	final, err := p.Run()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Could not start the interactive display: %v\n", err)

		m.exitCode = 1

		return m
	}

	if fm, ok := final.(*tuiModel); ok {
		return fm
	}

	return m
}

// introView is the confirmation screen: what the tool will touch, and what it will never touch, before a single file is read. Nothing scans until the maker says go.
func (m *tuiModel) introView() string {
	var b strings.Builder

	b.WriteString("\n")
	fmt.Fprintf(&b, "%s\n\n", dimStyle.Render(versionLabel()))
	b.WriteString("Some Half Life journal pictures were lost when the website had an upload\n")
	b.WriteString("accident in December. Your browser may still hold a copy of each one\n")
	b.WriteString("in its cache – this tool goes looking for them and zips up anything\n")
	b.WriteString("it finds, ready to upload back at\n")
	b.WriteString(linkStyle.Render("https://halflife.hackclub.com/save-journal-images."))
	b.WriteString("\n\n")
	fmt.Fprintf(&b, "%s\n", accentStyle.Render("What this tool does"))
	b.WriteString("• Opens your browsers' cache folders ")
	b.WriteString(parenStyle.Render("(Chrome, Chromium, Helium, Brave,"))
	b.WriteString("\n")
	b.WriteString(parenStyle.Render("  Edge, Vivaldi, Opera, Firefox and Safari)"))
	b.WriteString(". If nothing turns up there, it can offer\n")
	b.WriteString("  to scan personal folders instead.\n")
	b.WriteString("• Reads those cache files and checks each picture-shaped chunk\n")
	b.WriteString("  against the fingerprints ")
	b.WriteString(parenStyle.Render("(SHA-256 hashes)"))
	b.WriteString(" of the missing pictures.\n")
	b.WriteString("• Writes any matches it finds to your output folder ")
	b.WriteString(parenStyle.Render("(see below)"))
	b.WriteString(" –\n")
	b.WriteString("  the pictures plus a .zip file for uploading to Half Life.\n")
	b.WriteString("  That is all it writes.\n\n")
	fmt.Fprintf(&b, "%s\n", accentStyle.Render("What it does not do"))
	b.WriteString("• ")
	b.WriteString(boldStyle.Render("No"))
	b.WriteString(" network access: ")
	b.WriteString(boldStyle.Render("nothing"))
	b.WriteString(" is uploaded or sent anywhere by this tool.\n")
	b.WriteString("• It does ")
	b.WriteString(boldStyle.Render("not"))
	b.WriteString(" read your passwords, cookies, browsing history, messages\n")
	b.WriteString("  or documents – only browser cache files.\n")
	b.WriteString("• It does ")
	b.WriteString(boldStyle.Render("not"))
	b.WriteString(" change or delete anything in your browser: reading only.\n")
	b.WriteString("• It ")
	b.WriteString(boldStyle.Render("only"))
	b.WriteString(" writes files if it finds anything useful.\n\n")
	fmt.Fprintf(&b, "%s\n\n", dimStyle.Render(fmt.Sprintf("Matches will be saved to %s.", m.opts.out)))
	b.WriteString(questionStyle.Render("Do you want to proceed?"))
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

// personalPending reports whether the personal-folders stage is still to come, whatever earlier stages found.
func (m *tuiModel) personalPending() bool {
	return !m.personalDone
}

// promptBlock renders one Yes/No question with arrow-key selection.
func (m *tuiModel) promptBlock(b *strings.Builder, question string, declined bool) {
	b.WriteString(questionStyle.Render(question))
	b.WriteString("  ")
	b.WriteString(confirmChoice("Yes", !declined))
	b.WriteString("   ")
	b.WriteString(confirmChoice("No", declined))
	b.WriteString("\n")
	fmt.Fprintf(b, "%s\n\n", dimStyle.Render("← → to choose, Enter to confirm"))
}

// promptingCleanup reports whether the results screen is currently asking whether to remove the unzipped folder, offered only after a save that found pictures.
func (m *tuiModel) promptingCleanup() bool {
	return m.state == stateDone && len(m.found) > 0 && m.zipPath != "" && !m.cleanupDone
}

func (m *tuiModel) doneView(w int) string {
	var b strings.Builder

	if m.saveErr != nil {
		fmt.Fprintf(&b, "%s\n\n", errorStyle.Bold(true).Render("Could not save the recovered files"))
		fmt.Fprintf(&b, "Saving to %s failed: %v\n", m.opts.out, m.saveErr)
		fmt.Fprintf(&b, "%s\n\n", dimStyle.Render("Try a different output folder on the options screen."))
		b.WriteString(dimStyle.Render("Press Enter to finish."))

		return b.String()
	}

	for _, line := range summarise(m.stats, m.elapsed, m.opts.maxSizeMB) {
		trimmed := strings.TrimSpace(line)

		if head, paren, ok := splitParen(trimmed); ok {
			fmt.Fprintf(&b, "%s", dimStyle.Render(head))
			fmt.Fprintf(&b, "%s\n", parenStyle.Render(paren))
		} else {
			fmt.Fprintf(&b, "%s\n", dimStyle.Render(trimmed))
		}
	}

	b.WriteString("\n")

	if m.cancelled {
		note := "Stopped early, as requested."

		if m.forceStopped {
			note = "Stopped immediately, as requested."
		}

		fmt.Fprintf(&b, "%s\n\n", warnStyle.Render(note))
	}

	if len(m.found) == 0 {
		b.WriteString(boldStyle.Render("No matching cached images were found. "))
		b.WriteString("Nothing was written.\n\n")

		switch {
		case m.personalPending():
			b.WriteString("We could search your personal folders for pictures instead.\n\n")
			m.promptBlock(&b, "Do you want to scan them too?", m.mediaDeclined)
		case m.extrasPending():
			b.WriteString("Still nothing in your personal folders.\n\n")
			m.promptBlock(&b, "Do you want to also scan a folder or file of your choice?", m.extrasDeclined)
		default:
			b.WriteString(dimStyle.Render("Press Enter to finish."))
		}

		return b.String()
	}

	noun := "images"

	if len(m.found) == 1 {
		noun = "image"
	}

	fmt.Fprintf(&b, "%s\n\n", okStyle.Bold(true).Render("🎉 Thank you for helping to save Half Life!"))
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

	if m.personalPending() {
		b.WriteString("We could also search your personal folders for pictures.\n\n")
		m.promptBlock(&b, "Do you want to scan them too?", m.mediaDeclined)

		return b.String()
	}

	if m.extrasPending() {
		b.WriteString("There may be more in a folder or file of your choice.\n\n")
		m.promptBlock(&b, "Do you want to also scan a folder or file of your choice?", m.extrasDeclined)

		return b.String()
	}

	b.WriteString("\n")

	var picturesBytes int64

	for _, mt := range m.found {
		picturesBytes += int64(mt.Bytes)
	}

	countLabel := fmt.Sprintf("%d pictures", len(m.found))

	if len(m.found) == 1 {
		countLabel = "1 picture"
	}

	b.WriteString("Saved to ")
	b.WriteString(boldStyle.Render(m.opts.out))
	fmt.Fprintf(&b, " (%s, %s)\n", countLabel, formatBytes(picturesBytes))
	b.WriteString("Created ")
	b.WriteString(boldStyle.Render(m.zipPath))
	fmt.Fprintf(&b, " (%s)\n\n", formatBytes(m.zipSize))
	b.WriteString(boldStyle.Render("Upload that zip at "))
	b.WriteString(linkStyle.Render("halflife.hackclub.com/save-journal-images"))
	b.WriteString(" to put the pictures back.\n")

	if m.promptingCleanup() {
		b.WriteString("The .zip file stays either way.\n\n")
		m.promptBlock(&b, "Do you want to remove the unzipped folder now?", !m.cleanupYes)

		return b.String()
	}

	if m.removedFolder {
		fmt.Fprintf(&b, "%s\n\n", okStyle.Render("Removed the unzipped folder."))
	}

	if m.cleanupErr != "" {
		fmt.Fprintf(&b, "%s\n\n", errorStyle.Render("Could not remove the folder: "+m.cleanupErr))
	}

	b.WriteString(dimStyle.Render("Press Enter to finish."))

	return b.String()
}

// promptingExtras reports whether the results screen is currently asking about one folder or file of the maker's choice, offered only once caches and personal folders have both been covered.
func (m *tuiModel) promptingExtras() bool {
	return m.state == stateDone && m.extrasPending()
}

// promptingPersonal reports whether the results screen is currently asking about personal folders.
func (m *tuiModel) promptingPersonal() bool {
	return m.state == stateDone && m.personalPending()
}

func (m *tuiModel) saveCmd() tea.Msg {
	// Nothing found writes nothing, exactly as the plain run does.
	if len(m.found) == 0 {
		return saveFinishedMsg{}
	}

	zipPath, err := saveMatches(m.opts.out, m.found)

	var zipSize int64

	if err == nil {
		if st, serr := os.Stat(zipPath); serr == nil {
			zipSize = st.Size()
		}
	}

	return saveFinishedMsg{
		zipPath: zipPath,
		zipSize: zipSize,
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

	m.scanner.run(m.scanFiles, m.scanDirs)
	m.program.Send(scanFinishedMsg{})

	return nil
}

// showStats advances the displayed counters, never backwards: progress snapshots can be
// delivered out of order against tick polls, and a stale one must not make the count drop.
func (m *tuiModel) showStats(snap scanStats) {
	if snap.FilesScanned > m.stats.FilesScanned || snap.FilesScanned == m.stats.FilesScanned && snap.BytesScanned >= m.stats.BytesScanned {
		m.stats = snap
	}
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
	m.forceStopped = false

	if m.started.IsZero() {
		m.started = time.Now()
	}

	m.elapsed = 0
	m.stats = m.baseStats

	return tea.Batch(m.scanCmd, m.tickCmd)
}

// rescanMediaFolders widens an empty search to the personal folders, keeping everything already scanned out of the second pass.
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

	var addedDirs []string

	for _, d := range c.dirs {
		if !known[d] {
			addedDirs = append(addedDirs, d)
		}
	}

	if len(addedDirs) == 0 {
		return nil, false
	}

	m.dirs = c.dirs
	m.scanDirs = addedDirs
	m.scanFiles = nil
	m.scanner = newScanner(m.opts, m.hashes)
	m.current = ""
	m.cancelled = false
	m.zipPath = ""
	m.saveErr = nil
	m.exitCode = 0
	m.personalDone = true
	m.mediaDeclined = false

	return m.startScanning(), true
}

// startExtrasScan validates the chosen paths and scans only what has not been scanned already.
func (m *tuiModel) startExtrasScan() tea.Cmd {
	m.extraError = ""
	paths := parseExtrasValue(m.extraInput.Value())

	if len(paths) == 0 {
		m.extraError = "Type a folder or file path first."

		return nil
	}

	c := &cacheDirs{
		dirs: append([]string{}, m.dirs...),
	}

	var files, problems []string

	for _, path := range paths {
		switch st, err := os.Stat(path); {
		case err != nil:
			problems = append(problems, "Not found: "+path)
		case st.Mode().IsRegular():
			files = append(files, path)
		case st.IsDir():
			c.add(path)
		default:
			problems = append(problems, "Not a folder or file: "+path)
		}
	}

	if len(problems) > 0 {
		m.extraError = strings.Join(problems, " ")

		return nil
	}

	known := map[string]bool{}

	for _, d := range m.dirs {
		known[d] = true
	}

	var newDirs []string

	for _, d := range c.dirs {
		if !known[d] {
			newDirs = append(newDirs, d)
		}
	}

	if len(newDirs) == 0 && len(files) == 0 {
		m.extraError = "Those folders have already been scanned. Try a different folder or file."

		return nil
	}

	m.extraInput.Blur()

	m.dirs = c.dirs
	m.scanDirs = newDirs
	m.scanFiles = files
	m.extrasDone = true
	m.scanner = newScanner(m.opts, m.hashes)
	m.current = ""
	m.cancelled = false
	m.zipPath = ""
	m.saveErr = nil
	m.exitCode = 0

	return m.startScanning()
}

// startFromOptions validates the choices, resolves folders and the hash list, and either
// begins the scan in the display or hands a plain run to main when plain output was chosen.
func (m *tuiModel) startFromOptions() tea.Cmd {
	m.optionError = ""
	parsed, err := strconv.ParseFloat(strings.TrimSpace(m.optMax.Value()), 64)

	if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) || parsed <= 0 {
		m.optionError = "Skip-files size must be a positive number of MB."

		return nil
	}

	opts := &options{
		maxSizeMB: parsed,
		out: absPathString(m.optOut.Value()),
	}
	hashes := loadHashes()
	dirs, extras, warnings := discover(opts)
	m.optWarnings = warnings

	if len(dirs) == 0 && len(extras) == 0 {
		m.optionError = "No browser cache folders were found on this computer."

		return nil
	}

	m.opts = opts
	m.hashes = hashes
	m.dirs = dirs
	m.scanDirs = dirs
	m.scanFiles = extras
	m.scanner = newScanner(opts, hashes)

	return m.startScanning()
}

func (m *tuiModel) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = msg.Width
		m.height = msg.Height
	case tickMsg:
		m.elapsed = time.Since(m.started)

		if m.state == stateScanning {
			// Progress callbacks only fire every 2000 files, which can leave the counters
			// sitting still for over a second on a slow stretch; poll them on the tick so
			// the display tracks the scan continuously however few files completed.
			m.showStats(addScanStats(m.baseStats, m.scanner.statsSnapshot()))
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
		m.showStats(addScanStats(m.baseStats, msg.stats))
	case matchFoundMsg:
		m.found = append(m.found, msg.match)
	case scanFinishedMsg:
		m.baseStats = addScanStats(m.baseStats, m.scanner.stats)

		m.showStats(m.baseStats)

		m.elapsed = time.Since(m.started)

		if m.personalPending() || m.extrasPending() {
			m.state = stateDone

			return m, nil
		}

		m.state = stateSaving

		return m, m.saveCmd
	case saveFinishedMsg:
		m.state = stateDone
		m.zipPath = msg.zipPath
		m.zipSize = msg.zipSize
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
					m.declinedExit = true

					return m, tea.Quit
				}

				m.state = stateOptions

				return m, nil
			case "ctrl+c", "esc":
				return m, tea.Quit
			}

			return m, nil
		}

		if m.state == stateOptions {
			return m.updateOptions(msg)
		}

		if m.state == stateExtras {
			return m.updateExtrasInput(msg)
		}

		switch msg.String() {
		case "ctrl+c", "esc", "q":
			if m.state == stateScanning && m.cancelled && !m.forceStopped && msg.String() != "q" {
				m.forceStopped = true

				m.scanner.forceStop.Store(true)

				return m, nil
			}

			if m.state == stateScanning && !m.cancelled {
				m.cancelled = true

				m.scanner.cancelled.Store(true)

				return m, nil
			}

			if m.state == stateDone {
				return m, tea.Quit
			}
		case "left":
			if m.promptingCleanup() {
				m.cleanupYes = true
			}

			if m.promptingPersonal() {
				m.mediaDeclined = false
			}

			if m.promptingExtras() {
				m.extrasDeclined = false
			}
		case "right":
			if m.promptingCleanup() {
				m.cleanupYes = false
			}

			if m.promptingPersonal() {
				m.mediaDeclined = true
			}

			if m.promptingExtras() {
				m.extrasDeclined = true
			}
		case "enter":
			if m.state == stateDone {
				if m.promptingCleanup() {
					if m.cleanupYes {
						if err := os.RemoveAll(m.opts.out); err != nil {
							m.cleanupErr = err.Error()
						} else {
							m.removedFolder = true
						}

						m.cleanupDone = true

						return m, nil
					}

					return m, tea.Quit
				}

				if m.promptingPersonal() {
					if m.mediaDeclined {
						m.personalDone = true
						m.mediaDeclined = false

						return m, nil
					}

					if cmd, ok := m.rescanMediaFolders(); ok {
						return m, cmd
					}
				}

				if m.promptingExtras() {
					if m.extrasDeclined {
						m.extrasDone = true
						m.state = stateSaving

						return m, m.saveCmd
					}

					m.state = stateExtras

					m.extraInput.Focus()

					return m, textinput.Blink
				}

				return m, tea.Quit
			}
		}
	}

	return m, nil
}

func (m *tuiModel) updateOptions(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	if m.editing {
		switch msg.String() {
		case "enter", "esc":
			m.focusedInput().Blur()

			m.editing = false

			return m, nil
		}

		var cmd tea.Cmd

		*m.focusedInput(), cmd = m.focusedInput().Update(msg)

		return m, cmd
	}

	switch msg.String() {
	case "ctrl+c":
		return m, tea.Quit
	case "esc":
		m.state = stateIntro
		m.introDeclined = false

		return m, nil
	case "k", "up":
		if m.optCursor > 0 {
			m.optCursor--
		}
	case "down", "j":
		if m.optCursor < optRowCount-1 {
			m.optCursor++
		}
	case "enter":
		if m.optCursor == optRowStart {
			return m, m.startFromOptions()
		}

		m.focusedInput().Focus()

		m.editing = true

		return m, textinput.Blink
	}

	return m, nil
}

func (m *tuiModel) updateExtrasInput(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "ctrl+c":
		return m, tea.Quit
	case "esc":
		m.extraInput.Blur()

		m.extrasDone = true

		if len(m.found) > 0 {
			m.state = stateSaving

			return m, m.saveCmd
		}

		m.state = stateDone

		return m, nil
	case "enter":
		return m, m.startExtrasScan()
	}

	var cmd tea.Cmd

	m.extraInput, cmd = m.extraInput.Update(msg)

	return m, cmd
}

// writeLabel writes an options row label with any parenthesised aside de-emphasised.
func writeLabel(b *strings.Builder, label string) {
	if head, paren, ok := splitParen(label); ok {
		b.WriteString(head)
		b.WriteString(parenStyle.Render(paren))

		return
	}

	b.WriteString(label)
}

func (m *tuiModel) View() string {
	var b strings.Builder

	w := m.contentWidth()

	fmt.Fprintf(&b, "%s\n", titleStyle.Render("HALF LIFE JOURNAL IMAGE RECOVERY"))

	if m.state == stateIntro {
		b.WriteString(m.introView())
		return lipgloss.NewStyle().Padding(1, 2).Width(w + 4).Render(b.String())
	}

	if m.state == stateOptions {
		b.WriteString(m.optionsView())
		return lipgloss.NewStyle().Padding(1, 2).Width(w + 4).Render(b.String())
	}

	if m.state == stateExtras {
		b.WriteString(m.extrasView())
		return lipgloss.NewStyle().Padding(1, 2).Width(w + 4).Render(b.String())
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

		switch {
		case m.forceStopped:
			fmt.Fprintf(&b, "%s\n", warnStyle.Render("\nStopping now – pictures found so far will still be saved."))
		case m.cancelled:
			fmt.Fprintf(&b, "%s\n", warnStyle.Render("\nStopping after this file – pictures found so far will still be saved. Press Esc again to stop immediately."))
		default:
			b.WriteString(dimStyle.Render("\nPress Esc to stop early "))
			b.WriteString(parenStyle.Render("(pictures found so far are still saved)."))
			b.WriteString("\n")
		}
	case stateSaving:
		b.WriteString(m.spinner.View())
		b.WriteString(" Saving your pictures and zipping them up…\n")
	case stateDone:
		b.WriteString(m.doneView(w))
	}

	return lipgloss.NewStyle().Padding(1, 2).Width(w + 4).Render(b.String())
}

func (m *tuiModel) optionsView() string {
	var b strings.Builder

	b.WriteString("\n")
	fmt.Fprintf(&b, "%s\n", accentStyle.Render("Search options"))
	b.WriteString(dimStyle.Render("Change anything you like, or just start looking with the defaults."))
	b.WriteString("\n\n")

	if m.optionError != "" {
		fmt.Fprintf(&b, "%s\n\n", errorStyle.Render(m.optionError))
	}

	for _, warning := range m.optWarnings {
		fmt.Fprintf(&b, "%s\n", warnStyle.Render(warning))
	}

	if len(m.optWarnings) > 0 {
		b.WriteString("\n")
	}

	rowStart := func(idx int) {
		if m.optCursor == idx {
			b.WriteString("▸ ")
		} else {
			b.WriteString("  ")
		}
	}
	textRow := func(idx int, label string, input *textinput.Model) {
		rowStart(idx)
		writeLabel(&b, label)
		b.WriteString("  ")

		switch {
		case m.editing && m.optCursor == idx:
			b.WriteString(input.View())
		case input.Value() != "":
			b.WriteString(input.Value())
		default:
			b.WriteString(dimStyle.Render(input.Placeholder))
		}

		b.WriteString("\n")
	}

	textRow(optRowOut, "Save matches to", &m.optOut)
	textRow(optRowMaxSize, "Skip files larger than (MB)", &m.optMax)
	rowStart(optRowStart)
	b.WriteString(accentStyle.Render("Start looking"))
	b.WriteString("\n\n")
	b.WriteString(dimStyle.Render("↑↓ choose • Enter to edit or confirm • Esc back"))
	b.WriteString("\n")

	return b.String()
}

func (m *tuiModel) extrasView() string {
	var b strings.Builder

	b.WriteString("\n")
	fmt.Fprintf(&b, "%s\n\n", accentStyle.Render("One folder or file of your choice"))
	b.WriteString("Type the path of a folder or file the tool has not looked in yet – a browser\n")
	b.WriteString("cache in an unusual place, a backup drive, wherever copies might be.\n")
	b.WriteString("Separate several paths with ; and press Enter to scan them.\n\n")

	if m.extraError != "" {
		fmt.Fprintf(&b, "%s\n\n", errorStyle.Render(m.extraError))
	}

	b.WriteString(m.extraInput.View())
	b.WriteString("\n\n")
	b.WriteString(dimStyle.Render("Enter to scan • Esc to finish without it"))
	b.WriteString("\n")

	return b.String()
}
