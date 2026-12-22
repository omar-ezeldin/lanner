package handover

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestName(t *testing.T) {
	for _, c := range []struct{ name, mime, want string }{
		{"Report.pdf", "", "Report.pdf"},
		{"جدول المواعيد.pdf", "", "جدول المواعيد.pdf"},
		{"..\\..\\evil.pdf", "", ".._.._evil.pdf"},
		{"C:\\x/y.txt", "", "C__x_y.txt"},
		{"photo\u202efdp.exe", "", "photofdp.exe"},
		{"a.exe. . ", "", "a.exe"},
		{"a.exe\u200b", "", "a.exe"},
		{"photo.pdf.exe", "", "photo.pdf.exe"},
		{"x.pdf:evil.exe", "", "x.pdf_evil.exe"},
		{"con.txt", "", "_con.txt"},
		{"", "image/jpeg", "Lanner file.jpg"},
		{"", "application/x-msdownload", "Lanner file"},
		{"notes", "application/pdf; x=1", "notes.pdf"},
		{strings.Repeat("a", 300) + ".pdf", "", strings.Repeat("a", 100) + ".pdf"},
	} {
		if got := Name(c.name, c.mime); got != c.want {
			t.Errorf("%q: %q, want %q", c.name, got, c.want)
		}
	}
}

func TestCanOpen(t *testing.T) {
	for name, want := range map[string]bool{
		"a.pdf": true, "A.PDF": true, "a.docx": true, "photo.pdf.exe": false, "a.docm": false, "a.lnk": false, "a.js": false,
		"a.html": false, "a.svg": false, "a.py": false, "a.url": false, "a": false, "a.iso": false, "a.": false,
	} {
		if CanOpen(name) != want {
			t.Errorf("%s: %v", name, !want)
		}
	}
	// The page offers the same
	page, err := os.ReadFile("../../frontend/src/lib/openable.ts")
	if err != nil {
		t.Fatal(err)
	}
	list := regexp.MustCompile("(?s)`(.*?)`").FindSubmatch(page)
	if list == nil || !slices.Equal(strings.Fields(string(list[1])), Opens) {
		t.Error("frontend/src/lib/openable.ts has another list")
	}
}

func TestForOpening(t *testing.T) {
	dir := t.TempDir()
	from := filepath.Join(dir, "blob")
	if err := os.WriteFile(from, []byte("hello"), 0o600); err != nil {
		t.Fatal(err)
	}
	open := filepath.Join(dir, "open")
	path, err := ForOpening(open, from, "a.pdf")
	if err != nil || filepath.Base(path) != "a.pdf" {
		t.Fatal(path, err)
	}
	if st, _ := os.Stat(path); st.Mode().Perm()&0o200 != 0 {
		t.Error("can be written in")
	}
	if again, err := ForOpening(open, from, "a.pdf"); err != nil || again != path {
		t.Error(again, err)
	}
	Tidy(open, time.Hour)
	if _, err := os.Stat(path); err != nil {
		t.Error("gone too early")
	}
	Tidy(open, 0)
	if list, _ := os.ReadDir(open); len(list) != 0 {
		t.Error("still there")
	}
	if raw, _ := os.ReadFile(from); string(raw) != "hello" {
		t.Error("the file itself changed")
	}
}
