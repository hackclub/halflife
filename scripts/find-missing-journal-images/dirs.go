package main

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// cacheDirs accumulates folders to scan, dropping any already covered by a wider folder on the list.
type cacheDirs struct {
	dirs []string
}

func existsDir(p string) bool {
	st, err := os.Stat(p)

	return err == nil && st.IsDir()
}

func (c *cacheDirs) add(p string) {
	const sep string = string(filepath.Separator)

	if p == "" {
		return
	}

	resolved, err := filepath.Abs(p)
	if err != nil {
		resolved = filepath.Clean(p)
	}

	if !existsDir(resolved) {
		return
	}

	for _, existing := range c.dirs {
		prefix := existing
		if !strings.HasSuffix(prefix, sep) {
			prefix += sep
		}

		if resolved == existing || strings.HasPrefix(resolved, prefix) {
			return
		}
	}

	prefix := resolved
	if !strings.HasSuffix(prefix, sep) {
		prefix += sep
	}

	kept := c.dirs[:0]

	for _, existing := range c.dirs {
		if !strings.HasPrefix(existing, prefix) {
			kept = append(kept, existing)
		}
	}

	kept = append(kept, resolved)
	c.dirs = kept
}

func (c *cacheDirs) addChromiumProfiles(userDataDir string) {
	if !existsDir(userDataDir) {
		return
	}

	for _, sub := range []string{"Cache", filepath.Join("Service Worker", "CacheStorage")} {
		c.add(filepath.Join(userDataDir, sub))
	}

	entries, err := os.ReadDir(userDataDir)
	if err != nil {
		return
	}

	for _, e := range entries {
		if !e.IsDir() {
			continue
		}

		profile := filepath.Join(userDataDir, e.Name())

		for _, sub := range []string{"Cache", filepath.Join("Service Worker", "CacheStorage")} {
			c.add(filepath.Join(profile, sub))
		}
	}
}

func (c *cacheDirs) addFirefoxProfiles(base string) {
	if !existsDir(base) {
		return
	}

	entries, err := os.ReadDir(base)
	if err != nil {
		return
	}

	for _, e := range entries {
		if !e.IsDir() {
			continue
		}

		c.add(filepath.Join(base, e.Name(), "cache2"))
		c.add(filepath.Join(base, e.Name(), "startupCache"))
	}
}

func join(elem ...string) string {
	parts := make([]string, 0, len(elem))

	for _, e := range elem {
		if e != "" {
			parts = append(parts, e)
		}
	}

	return filepath.Join(parts...)
}

// mediaFolderPaths are the personal folders --media adds to the search: the places downloaded pictures tend to end up.
func mediaFolderPaths() []string {
	home, _ := os.UserHomeDir()
	names := []string{"Desktop", "Downloads", "Documents", "Pictures", "Movies", "Videos"}
	paths := make([]string, 0, len(names))

	for _, name := range names {
		paths = append(paths, join(home, name))
	}

	return paths
}

// discover finds the browser cache folders for this platform, plus any --media folders and --extra paths.
func discover(opts *options) (dirs, extraFiles, warnings []string) {
	home, _ := os.UserHomeDir()
	c := &cacheDirs{}

	switch runtime.GOOS {
	case "darwin":
		caches := join(home, "Library", "Caches")

		for _, p := range []string{
			"Google/Chrome",
			"Google/Chrome Beta",
			"Google/Chrome Canary",
			"Chromium",
			"net.imput.helium",
			"BraveSoftware/Brave-Browser",
			"BraveSoftware",
			"Microsoft Edge",
			"Microsoft Edge Beta",
			"Microsoft Edge Dev",
			"Microsoft Edge Canary",
			"Vivaldi",
			"com.operasoftware.Opera",
			"com.apple.Safari",
			"com.apple.Safari.SafeBrowsing",
			"company.thebrowser.Browser",
			"Arc",
			"Firefox",
			"org.mozilla.firefox",
			"zen",
			"Waterfox",
			"LibreWolf",
			"librewolf",
			"Floorp",
		} {
			c.add(join(caches, filepath.FromSlash(p)))
		}

		c.add(join(home, "Library", "WebKit", "com.apple.Safari"))
		c.add(join(home, "Library", "Containers", "com.apple.Safari", "Data", "Library", "Caches"))
		c.add(join(home, "Library", "Containers", "com.apple.Safari", "Data", "Library", "WebKit"))

		appSupport := join(home, "Library", "Application Support")

		for _, p := range []string{
			"Firefox/Profiles",
			"zen/Profiles",
			"Waterfox/Profiles",
			"LibreWolf/Profiles",
			"librewolf/Profiles",
			"Floorp/Profiles",
		} {
			c.addFirefoxProfiles(join(appSupport, filepath.FromSlash(p)))
		}
	case "windows":
		local := os.Getenv("LOCALAPPDATA")
		if local == "" {
			local = join(home, "AppData", "Local")
		}

		roaming := os.Getenv("APPDATA")
		if roaming == "" {
			roaming = join(home, "AppData", "Roaming")
		}

		for _, p := range []string{
			"Google/Chrome/User Data",
			"Google/Chrome Beta/User Data",
			"Google/Chrome SxS/User Data",
			"Chromium/User Data",
			"Helium/User Data",
			"imput/Helium/User Data",
			"net.imput.helium/User Data",
			"net.imput.helium",
			"BraveSoftware/Brave-Browser/User Data",
			"Microsoft/Edge/User Data",
			"Microsoft/Edge Beta/User Data",
			"Microsoft/Edge Dev/User Data",
			"Microsoft/Edge SxS/User Data",
			"Vivaldi/User Data",
			"Opera Software/Opera Stable",
			"Arc/User Data",
			"Yandex/YandexBrowser/User Data",
		} {
			c.addChromiumProfiles(join(local, filepath.FromSlash(p)))
		}

		for _, p := range []string{
			"Mozilla/Firefox/Profiles",
			"zen/Profiles",
			"Waterfox/Profiles",
			"LibreWolf/Profiles",
			"librewolf/Profiles",
			"Floorp/Profiles",
		} {
			c.addFirefoxProfiles(join(local, filepath.FromSlash(p)))
			c.addFirefoxProfiles(join(roaming, filepath.FromSlash(p)))
		}
	default:
		cache := os.Getenv("XDG_CACHE_HOME")
		if cache == "" {
			cache = join(home, ".cache")
		}

		config := os.Getenv("XDG_CONFIG_HOME")
		if config == "" {
			config = join(home, ".config")
		}

		browserDirs := []string{
			"google-chrome",
			"google-chrome-beta",
			"google-chrome-unstable",
			"chromium",
			"chromium-browser",
			"net.imput.helium",
			"BraveSoftware",
			"microsoft-edge",
			"microsoft-edge-beta",
			"microsoft-edge-dev",
			"vivaldi",
			"opera",
			"yandex-browser",
			"mozilla/firefox",
			"zen",
			"librewolf",
			"waterfox",
		}

		for _, p := range browserDirs {
			c.add(join(cache, filepath.FromSlash(p)))
		}

		c.addFirefoxProfiles(join(cache, "mozilla", "firefox"))

		for _, p := range browserDirs {
			full := join(config, filepath.FromSlash(p))

			c.addChromiumProfiles(full)
			c.addFirefoxProfiles(full)
		}

		for _, snap := range []string{"chromium", "firefox", "brave", "helium", "vivaldi", "zen"} {
			base := join(home, "snap", snap, "common")

			c.add(join(base, ".cache"))
			c.addChromiumProfiles(join(base, "chromium"))

			for _, p := range []string{
				".config/chromium",
				".config/net.imput.helium",
				".config/google-chrome",
				".config/BraveSoftware/Brave-Browser",
				".config/vivaldi",
			} {
				c.addChromiumProfiles(join(base, filepath.FromSlash(p)))
			}

			c.addFirefoxProfiles(join(base, ".mozilla", "firefox"))
		}

		for _, flatpak := range []string{
			"com.google.Chrome",
			"org.chromium.Chromium",
			"com.brave.Browser",
			"com.microsoft.Edge",
			"org.mozilla.firefox",
			"com.vivaldi.Vivaldi",
			"io.github.zen_browser.zen",
			"io.gitlab.librewolf-community",
		} {
			base := join(home, ".var", "app", flatpak)

			c.add(join(base, "cache"))
			c.add(join(base, "config"))
			c.addFirefoxProfiles(join(base, ".mozilla", "firefox"))
		}
	}

	if opts.media {
		for _, p := range mediaFolderPaths() {
			c.add(p)
		}
	}

	for _, p := range opts.extras {
		st, err := os.Stat(p)
		if err != nil {
			warnings = append(warnings, fmt.Sprintf("Warning: --extra path not found: %s", p))
			continue
		}

		switch {
		case st.Mode().IsRegular():
			extraFiles = append(extraFiles, p)
		case st.IsDir():
			c.add(p)
		default:
			warnings = append(warnings, fmt.Sprintf("Warning: --extra path is not a regular file or folder: %s", p))
		}
	}

	return c.dirs, extraFiles, warnings
}
