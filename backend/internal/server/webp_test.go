package server

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestMovingStickersSayTheyAreSeeThrough(t *testing.T) {
	webp := func(flags byte) string {
		return "RIFF\x20\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00" + string([]byte{flags}) + "rest of it"
	}
	get := func(body, part string) string {
		t.Helper()
		path := filepath.Join(t.TempDir(), "a.webp")
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		w, r := httptest.NewRecorder(), httptest.NewRequest("GET", "/", nil)
		if part != "" {
			r.Header.Set("Range", part)
		}
		serve(w, r, path)
		if kept, _ := os.ReadFile(path); string(kept) != body {
			t.Fatal("the file itself was changed")
		}
		return w.Body.String()
	}
	for name, c := range map[string]struct{ body, part, want string }{
		"moving":         {webp(0x0a), "", webp(0x1a)},
		"in parts":       {webp(0x0a), "bytes=18-22", webp(0x1a)[18:23]},
		"right already":  {webp(0x12), "", webp(0x12)},
		"standing still": {webp(0x08), "", webp(0x08)},
		"something else": {"a photo that is longer than its head", "", "a photo that is longer than its head"},
		"short":          {"RIFF", "", "RIFF"},
	} {
		if got := get(c.body, c.part); got != c.want {
			t.Errorf("%s: %q", name, got)
		}
	}
}
