package media

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCachePutDeduplicateAndLookup(t *testing.T) {
	root := t.TempDir()
	cache, err := Open(root, "acc-personal")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	// Minimal valid PNG header bytes.
	pngBytes := []byte{
		0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
		0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
	}
	wantSum := sha256.Sum256(pngBytes)
	wantHash := hex.EncodeToString(wantSum[:])

	first, err := cache.Put(bytes.NewReader(pngBytes), "", "photo.unknown")
	if err != nil {
		t.Fatalf("Put first: %v", err)
	}
	if first.SHA256 != wantHash {
		t.Fatalf("SHA256 = %s, want %s", first.SHA256, wantHash)
	}
	if first.Ext != ".png" || first.MimeType != "image/png" {
		t.Fatalf("detected (%s, %s), want (.png, image/png)", first.Ext, first.MimeType)
	}
	if first.Deduplicated {
		t.Fatal("expected first write not to be deduplicated")
	}

	// Check content-addressed path layout: accounts/<id>/media/<sha[:2]>/<sha><ext>.
	expectedPath := filepath.Join(root, "accounts", "acc-personal", "media", wantHash[:2], wantHash+".png")
	if first.Path != expectedPath {
		t.Fatalf("Path = %s, want %s", first.Path, expectedPath)
	}

	st, err := os.Stat(first.Path)
	if err != nil {
		t.Fatalf("stat blob: %v", err)
	}
	if perm := st.Mode().Perm(); perm != 0o600 {
		t.Fatalf("blob perm = %o, want 0600", perm)
	}

	// Deduplication on second write.
	second, err := cache.Put(bytes.NewReader(pngBytes), "image/png", "copy.png")
	if err != nil {
		t.Fatalf("Put second: %v", err)
	}
	if !second.Deduplicated {
		t.Fatal("expected second write to deduplicate")
	}

	// Lookup and read back.
	rc, err := cache.Open(wantHash, ".png")
	if err != nil {
		t.Fatalf("Open blob: %v", err)
	}
	got, _ := io.ReadAll(rc)
	_ = rc.Close()
	if !bytes.Equal(got, pngBytes) {
		t.Fatal("read bytes mismatch")
	}

	found, err := cache.FindByHash(wantHash)
	if err != nil {
		t.Fatalf("FindByHash: %v", err)
	}
	if found.Path != expectedPath {
		t.Fatalf("FindByHash path = %s, want %s", found.Path, expectedPath)
	}

	totalBytes, count, err := cache.TotalSize()
	if err != nil {
		t.Fatalf("TotalSize: %v", err)
	}
	if count != 1 || totalBytes != int64(len(pngBytes)) {
		t.Fatalf("TotalSize = (%d, %d), want (%d, 1)", totalBytes, count, len(pngBytes))
	}

	if err := cache.Delete(wantHash, ".png"); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if cache.Exists(wantHash, ".png") {
		t.Fatal("expected blob to be deleted")
	}
}

func TestCacheRejectsTraversalAndUnsafeExtensions(t *testing.T) {
	root := t.TempDir()
	for _, bad := range []string{"", "../evil", "a/b", "a\\b", ".."} {
		if _, err := Open(root, bad); !errors.Is(err, ErrInvalidAccountID) {
			t.Errorf("Open(%q) err = %v, want ErrInvalidAccountID", bad, err)
		}
	}

	cache, err := Open(root, "acc-work")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	if _, err := cache.Path("../etc/passwd", ".bin"); !errors.Is(err, ErrInvalidHash) {
		t.Errorf("expected ErrInvalidHash, got %v", err)
	}
	validHash := strings.Repeat("a", 64)
	if _, err := cache.Path(validHash, ".sh/../../x"); !errors.Is(err, ErrInvalidExtension) {
		t.Errorf("expected ErrInvalidExtension, got %v", err)
	}

	// Dangerous HTML / shell payloads fall back to safe .bin extension.
	info, err := cache.PutBytes([]byte("<script>alert(1)</script>"), "text/html", "evil.html")
	if err != nil {
		t.Fatalf("PutBytes: %v", err)
	}
	if info.Ext != ".bin" {
		t.Errorf("expected safe .bin extension for untrusted html, got %s", info.Ext)
	}
}

func TestOpenSweepsHalfUploads(t *testing.T) {
	root := t.TempDir()
	c, err := Open(root, "acc")
	if err != nil {
		t.Fatal(err)
	}
	tmp := filepath.Join(c.dir, ".tmp")
	if err := os.MkdirAll(tmp, 0o700); err != nil {
		t.Fatal(err)
	}
	for name, age := range map[string]time.Duration{"upload-old": 2 * time.Hour, "upload-new": time.Minute} {
		p := filepath.Join(tmp, name)
		if err := os.WriteFile(p, []byte("half"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, time.Now(), time.Now().Add(-age)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := Open(root, "acc"); err != nil {
		t.Fatal(err)
	}
	if left, _ := filepath.Glob(filepath.Join(tmp, "*")); len(left) != 1 || filepath.Base(left[0]) != "upload-new" {
		t.Fatalf("left: %v", left)
	}
}
