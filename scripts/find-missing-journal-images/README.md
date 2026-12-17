# Find missing journal images

A small standalone tool that looks for copies of the Half Life journal pictures lost in the December 2026 upload sweep inside your browser caches, and zips up anything it finds. Upload the zip at https://halflife.hackclub.com/save-journal-images (while signed in) and each picture goes back to the journal that lost it.

No dependencies to install and no network access: it is a single Go binary. In a terminal it shows a friendly live display of the search; `--no-tui` (or piping its output) gives plain text lines instead.

## Run it without building

Ask HQ for a prebuilt binary for your system (Windows, macOS, Linux), then double-click / run it in a terminal. If nothing is found, try:

```
find-missing-journal-images --media
find-missing-journal-images --media --extra ~/some/folder
```

Matches are saved to `~/lost-journal-matches` (add `--out <folder>` to change) as `<hash>.<ext>` files with a `matches.json`, plus `lost-journal-matches.zip` beside the folder. It writes nothing when it finds nothing. Run with `--help` for all options. Press `q` in the display to stop early — pictures found so far are still saved.

## Build it yourself

Needs Go 1.23 or newer ([go.dev/dl](https://go.dev/dl/)):

```
go build -o find-missing-journal-images .
./find-missing-journal-images --help
```

Cross-compile for everyone else's laptops from one machine, e.g.:

```
GOOS=windows GOARCH=amd64 go build -o find-missing-journal-images.exe .
GOOS=darwin  GOARCH=arm64 go build -o find-missing-journal-images-mac-arm64 .
GOOS=linux   GOARCH=amd64 go build -o find-missing-journal-images-linux .
```

## Notes

- The still-missing hash list is embedded as a plain list in `hashes_data.go` (the December 2026 incident snapshot — the same hashes the original JavaScript version carried). `--hashes <file.json>` accepts a replacement list: a JSON object mapping `sha256 -> {"e": "png", "p": ["Project"]}`, or that JSON text as a JSON string.
- Scans Chrome/Chromium/Helium/Brave/Edge/Vivaldi/Opera/Firefox/Safari caches on macOS, Linux and Windows, including Snap and Flatpak installs on Linux.
- Files larger than `--max-size-mb` (default 100) are skipped unread.
