# Find missing journal images

A small standalone tool that looks for copies of the Half Life journal pictures lost in the December 2026 upload sweep inside your browser caches, and zips up anything it finds. Upload the zip at https://halflife.hackclub.com/save-journal-images (while signed in) and each picture goes back to the journal that lost it.

No dependencies to install and no network access: it is a single Go binary with no command-line flags. In a terminal it explains what it does, asks for confirmation, then offers an options screen (personal folders, extra folders, output folder, hash list, size cap, plain-text mode) before the search. Piping its output instead gives plain text lines with the defaults.

## Run it without building

Ask HQ for a prebuilt binary for your system (Windows, macOS, Linux), then double-click / run it in a terminal:

```
find-missing-journal-images
```

Answer Yes to start, change anything on the options screen if you need to (turning on personal folders also looks in Desktop, Downloads, Documents, Pictures, Movies and Videos), and press Enter on **Start looking**. If the first search finds nothing, it asks whether to scan those personal folders too.

Matches are saved to `~/lost-journal-matches` (changeable on the options screen) as `<hash>.<ext>` files with a `matches.json`, plus `lost-journal-matches.zip` beside the folder. It writes nothing when it finds nothing. Press `q` in the display to stop early — pictures found so far are still saved.

## Build it yourself

Needs Go 1.23 or newer ([go.dev/dl](https://go.dev/dl/)):

```
go build -o find-missing-journal-images .
./find-missing-journal-images
```

Cross-compile for everyone else's laptops from one machine, e.g.:

```
GOOS=windows GOARCH=amd64 go build -o find-missing-journal-images.exe .
GOOS=darwin  GOARCH=arm64 go build -o find-missing-journal-images-mac-arm64 .
GOOS=linux   GOARCH=amd64 go build -o find-missing-journal-images-linux .
```

## Notes

- The still-missing hash list is embedded as a plain list in `hashes_data.go` (the December 2026 incident snapshot — the same hashes the original JavaScript version carried). The options screen accepts a replacement list file: a JSON object mapping `sha256 -> {"e": "png", "p": ["Project"]}`, or that JSON text as a JSON string.
- Scans Chrome/Chromium/Helium/Brave/Edge/Vivaldi/Opera/Firefox/Safari caches on macOS, Linux and Windows, including Snap and Flatpak installs on Linux.
- Files larger than the size cap on the options screen (default 100 MB) are skipped unread.
- Prefer flags? The original JavaScript version (`../find-missing-journal-images.mjs`) still takes `--media`, `--extra`, `--out`, `--hashes` and `--max-size-mb`, and needs Node.js 18+ (or Bun).
