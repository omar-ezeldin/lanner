// Package handover gives files that came with a message to the person: opened in the program
// Windows has for them, or saved. The files are other people's, so what could start a
// program is never opened, and both kinds keep Windows' mark "from the internet".
package handover

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"mime"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"
)

// Opens lists what may be opened with one press. A list of what is dangerous would never be
// complete. The page has the same one (frontend/src/lib/openable.ts).
var Opens = strings.Fields(`pdf txt csv md rtf log
	doc docx xls xlsx ppt pptx odt ods odp epub
	jpg jpeg png gif webp bmp tif tiff heic avif
	mp3 m4a aac ogg opus oga wav flac amr
	mp4 m4v mov webm mkv avi 3gp
	zip rar 7z tar gz
	ttf otf dwg dxf step stp stl sldprt sldasm slddrw`)

// Name makes a name from elsewhere one that Windows takes and that reads as what it is.
func Name(name, mimeType string) string {
	name = strings.Map(func(r rune) rune {
		// Unseen letters can turn "exe.pdf" round
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || r == unicode.ReplacementChar {
			return -1
		}
		if strings.ContainsRune(`<>:"/\|?*`, r) {
			return '_'
		}
		if unicode.IsSpace(r) {
			return ' '
		}
		return r
	}, name)
	name = strings.TrimRight(strings.TrimSpace(name), ". ")
	ext := filepath.Ext(name)
	stem := strings.TrimRight(strings.TrimSuffix(name, ext), ". ")
	if stem == "" {
		stem, ext = "Lanner file", ""
		if name != "" {
			stem = strings.TrimLeft(name, ".")
		}
	}
	if ext == "" {
		ext = extension(mimeType)
	}
	if r := []rune(stem); len(r) > 100 {
		stem = strings.TrimSpace(string(r[:100]))
	}
	// Names Windows keeps for devices
	first, _, _ := strings.Cut(strings.ToUpper(stem), ".")
	switch first = strings.TrimSpace(first); {
	case first == "CON", first == "PRN", first == "AUX", first == "NUL", len(first) == 4 && (first[:3] == "COM" || first[:3] == "LPT"):
		stem = "_" + stem
	}
	return stem + ext
}

func extension(mimeType string) string {
	kind, _, _ := mime.ParseMediaType(mimeType)
	switch kind {
	case "image/jpeg":
		return ".jpg"
	case "video/mp4":
		return ".mp4"
	case "audio/ogg":
		return ".ogg"
	case "audio/mpeg":
		return ".mp3"
	case "audio/mp4":
		return ".m4a"
	case "text/plain":
		return ".txt"
	}
	_, sub, _ := strings.Cut(kind, "/")
	for _, e := range Opens {
		if sub == e {
			return "." + e
		}
	}
	return ""
}

// CanOpen judges the name as Windows will.
func CanOpen(name string) bool {
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
	for _, e := range Opens {
		if ext == e {
			return true
		}
	}
	return false
}

// Copy puts the file at another place, marked as being from the internet. Half a file is never left there.
func Copy(from, to string) error {
	src, err := os.Open(from)
	if err != nil {
		return err
	}
	defer src.Close()
	return Write(src, to)
}

// Write is Copy for what isn't a file yet.
func Write(src io.Reader, to string) error {
	dst, err := os.CreateTemp(filepath.Dir(to), ".lanner-*.part")
	if err != nil {
		return err
	}
	tmp := dst.Name()
	_, err = io.Copy(dst, src)
	if bad := dst.Close(); err == nil {
		err = bad
	}
	if err == nil {
		err = os.Rename(tmp, to)
	}
	if err != nil {
		_ = os.Remove(tmp)
		return err
	}
	mark(to)
	return nil
}

// ForOpening makes the copy that is opened: read-only, so that somebody who writes in it is
// asked for a new place instead of losing it with the copy.
func ForOpening(dir, from, name string) (string, error) {
	sum := sha256.Sum256([]byte(from))
	dir = filepath.Join(dir, hex.EncodeToString(sum[:6]))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	to := filepath.Join(dir, name)
	want, err := os.Stat(from)
	if err != nil {
		return "", err
	}
	if have, err := os.Stat(to); err == nil && have.Size() == want.Size() {
		now := time.Now()
		_ = os.Chtimes(dir, now, now)
		return to, nil // may be open right now
	}
	if err := Copy(from, to); err != nil {
		return "", err
	}
	return to, os.Chmod(to, 0o400)
}

// Tidy takes away what was opened some days ago.
func Tidy(dir string, age time.Duration) {
	list, _ := os.ReadDir(dir)
	for _, d := range list {
		info, err := d.Info()
		if err != nil || !d.IsDir() || time.Since(info.ModTime()) < age {
			continue
		}
		path := filepath.Join(dir, d.Name())
		files, _ := os.ReadDir(path)
		for _, f := range files {
			_ = os.Chmod(filepath.Join(path, f.Name()), 0o600)
		}
		_ = os.RemoveAll(path)
	}
}
