package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEmbeddedPayload(t *testing.T) {
	hashes := loadHashes()
	if len(hashes) != 1143 {
		t.Errorf("embedded payload has %d hashes, want 1143", len(hashes))
	}

	for hash, info := range hashes {
		if len(hash) != 64 {
			t.Fatalf("hash %q is not 64 hex chars", hash)
		}

		if info.E == "" || len(info.P) == 0 {
			t.Fatalf("hash %s missing ext or projects: %+v", hash, info)
		}
	}
}

func mustPNG(t *testing.T) []byte {
	t.Helper()

	// A 1x1 transparent PNG.
	data, err := hex.DecodeString("89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da63fc5f0f0003030200efa2a75b0000000049454e44ae426082")
	if err != nil {
		t.Fatal(err)
	}

	return data
}

func TestImageLengths(t *testing.T) {
	png := mustPNG(t)
	if got := pngLength(png, 0); got != len(png) {
		t.Errorf("pngLength = %d, want %d", got, len(png))
	}

	if got := pngLength(png, 4); got != 0 {
		t.Errorf("pngLength at offset = %d, want 0", got)
	}

	gif := append([]byte("GIF89a"), 1, 0, 1, 0, 0, 0, 0, 0x21, 0x01, 1, 'x', 0, 0x3b)
	if got := gifLength(gif, 0); got != len(gif) {
		t.Errorf("gifLength = %d, want %d", got, len(gif))
	}

	webpBody := append([]byte("RIFF"), 0, 0, 0, 0)
	webpBody = append(webpBody, []byte("WEBP")...)
	webpBody[4] = byte(uint32(len(webpBody) - 8))
	webpBody[5] = byte(uint32(len(webpBody)-8) >> 8)

	if got := webpLength(webpBody, 0); got != len(webpBody) {
		t.Errorf("webpLength = %d, want %d", got, len(webpBody))
	}

	jpeg := []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 'a', 'b', 0xff, 0xd9}
	if got := jpegLength(jpeg, 0); got != len(jpeg) {
		t.Errorf("jpegLength = %d, want %d", got, len(jpeg))
	}
}

func shaHex(b []byte) string {
	sum := sha256.Sum256(b)

	return hex.EncodeToString(sum[:])
}

func BenchmarkScanner(b *testing.B) {
	png, err := os.ReadFile(filepath.Join("..", "..", "public", "art", "logo.png"))
	if err != nil {
		b.Fatal(err)
	}

	hash := shaHex(png)
	dir := b.TempDir()

	blob := append([]byte(strings.Repeat("junk", 4096)), png...)
	blob = append(blob, png...)

	for i := range 50 {
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("blob%02d", i)), blob, 0o644); err != nil {
			b.Fatal(err)
		}
	}

	b.ResetTimer()

	for range b.N {
		s := &scanner{
			hashes: map[string]hashInfo{
				hash: {
					E: "png",
					P: []string{"Bench"},
				},
			},
			maxBytes: 100 * 1024 * 1024,
			outDir: b.TempDir(),
			matches: map[string]*match{},
		}

		s.run(nil, []string{dir})

		if len(s.order) != 1 {
			b.Fatalf("found %d matches, want 1", len(s.order))
		}
	}
}

func TestScanAndSaveRoundtrip(t *testing.T) {
	png := mustPNG(t)
	hash := shaHex(png)
	dir := t.TempDir()
	cacheFile := filepath.Join(dir, "cacheblob")

	blob := append([]byte("junk-junk-junk-not-an-image"), png...)
	blob = append(blob, []byte("trailing")...)

	if err := os.WriteFile(cacheFile, blob, 0o644); err != nil {
		t.Fatal(err)
	}

	outDir := filepath.Join(t.TempDir(), "out")
	s := &scanner{
		hashes: map[string]hashInfo{
			hash: {
				E: "png",
				P: []string{"Test Project"},
			},
		},
		maxBytes: 100 * 1024 * 1024,
		outDir: outDir,
		matches: map[string]*match{},
	}

	s.run([]string{cacheFile}, nil)

	if len(s.order) != 1 {
		t.Fatalf("found %d matches, want 1", len(s.order))
	}

	if !bytes.Equal(s.order[0].Data, png) {
		t.Error("recovered bytes differ from the embedded PNG")
	}

	zipPath, err := saveMatches(outDir, s.order)
	if err != nil {
		t.Fatal(err)
	}

	r, err := zip.OpenReader(zipPath)
	if err != nil {
		t.Fatal(err)
	}

	defer func() {
		if err := r.Close(); err != nil {
			t.Error(err)
		}
	}()

	names := map[string][]byte{}

	for _, f := range r.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}

		data, err := io.ReadAll(rc)
		if err := rc.Close(); err != nil {
			t.Fatal(err)
		}

		if err != nil {
			t.Fatal(err)
		}

		names[f.Name] = data
	}

	if !bytes.Equal(names[hash+".png"], png) {
		t.Errorf("zip image entry mismatch: %v", names[hash+".png"])
	}

	if !strings.Contains(string(names["matches.json"]), `"hash": "`+hash+`"`) {
		t.Errorf("manifest missing hash: %s", names["matches.json"])
	}

	if _, err := os.Stat(filepath.Join(outDir, hash+".png")); err != nil {
		t.Errorf("saved file missing: %v", err)
	}
}
