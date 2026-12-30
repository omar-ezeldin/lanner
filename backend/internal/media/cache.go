package media

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var (
	// ErrInvalidAccountID indicates an unsafe or empty account identifier.
	ErrInvalidAccountID = errors.New("media: invalid account id")
	// ErrInvalidHash indicates an invalid SHA-256 hex digest.
	ErrInvalidHash = errors.New("media: invalid sha256 digest")
	// ErrInvalidExtension indicates an unsafe or malformed file extension.
	ErrInvalidExtension = errors.New("media: invalid file extension")
	// ErrPathTraversal indicates an attempted escape outside the media cache directory.
	ErrPathTraversal = errors.New("media: path traversal detected")
	// ErrNotFound indicates the requested blob does not exist in the cache.
	ErrNotFound = errors.New("media: blob not found")

	safeAccountIDRegex = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
	safeSHA256Regex    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	safeExtRegex       = regexp.MustCompile(`^\.[a-z0-9]{1,10}$`)
)

// mimeToExt maps well-known safe media MIME types to canonical extensions.
var mimeToExt = map[string]string{
	"image/jpeg":                    ".jpg",
	"image/jpg":                     ".jpg",
	"image/png":                     ".png",
	"image/webp":                    ".webp",
	"image/gif":                     ".gif",
	"image/avif":                    ".avif",
	"image/heic":                    ".heic",
	"image/heif":                    ".heif",
	"video/mp4":                     ".mp4",
	"video/webm":                    ".webm",
	"video/quicktime":               ".mov",
	"video/3gpp":                    ".3gp",
	"audio/ogg":                     ".ogg",
	"audio/opus":                    ".opus",
	"audio/mpeg":                    ".mp3",
	"audio/mp4":                     ".m4a",
	"audio/aac":                     ".aac",
	"audio/wav":                     ".wav",
	"audio/webm":                    ".weba",
	"application/pdf":               ".pdf",
	"application/zip":               ".zip",
	"application/json":              ".json",
	"text/plain":                    ".txt",
	"text/csv":                      ".csv",
	"application/octet-stream":      ".bin",
	"application/msword":            ".doc",
	"application/vnd.ms-excel":      ".xls",
	"application/vnd.ms-powerpoint": ".ppt",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document":   ".docx",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":         ".xlsx",
	"application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
}

// extToMime maps allowlisted canonical extensions back to MIME types.
var extToMime = map[string]string{
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".png":  "image/png",
	".webp": "image/webp",
	".gif":  "image/gif",
	".avif": "image/avif",
	".heic": "image/heic",
	".heif": "image/heif",
	".mp4":  "video/mp4",
	".webm": "video/webm",
	".mov":  "video/quicktime",
	".3gp":  "video/3gpp",
	".ogg":  "audio/ogg",
	".opus": "audio/opus",
	".mp3":  "audio/mpeg",
	".m4a":  "audio/mp4",
	".aac":  "audio/aac",
	".wav":  "audio/wav",
	".weba": "audio/webm",
	".pdf":  "application/pdf",
	".zip":  "application/zip",
	".json": "application/json",
	".txt":  "text/plain; charset=utf-8",
	".csv":  "text/csv; charset=utf-8",
	".doc":  "application/msword",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xls":  "application/vnd.ms-excel",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".ppt":  "application/vnd.ms-powerpoint",
	".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	".bin":  "application/octet-stream",
}

// BlobInfo describes a content-addressed file persisted in the media cache.
type BlobInfo struct {
	SHA256       string
	Ext          string
	MimeType     string
	SizeBytes    int64
	Path         string
	Deduplicated bool
}

// Cache manages content-addressed decrypted media files for a single account:
// <rootDir>/accounts/<accountId>/media/<sha256[:2]>/<sha256><ext>
type Cache struct {
	accountID string
	dir       string
}

// Open opens (and creates if needed) the isolated media cache for accountID.
func Open(rootDir, accountID string) (*Cache, error) {
	if !safeAccountIDRegex.MatchString(accountID) || strings.Contains(accountID, "..") {
		return nil, fmt.Errorf("%w: %q", ErrInvalidAccountID, accountID)
	}
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return nil, fmt.Errorf("media: resolve rootDir: %w", err)
	}
	dir := filepath.Join(absRoot, "accounts", accountID, "media")
	if !isSubpath(absRoot, dir) {
		return nil, ErrPathTraversal
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("media: mkdir %s: %w", dir, err)
	}
	c := &Cache{
		accountID: accountID,
		dir:       dir,
	}
	c.sweep()
	return c, nil
}

// Dir returns the absolute path to the account's media directory.
func (c *Cache) Dir() string {
	return c.dir
}

// AccountID returns the owning account ID.
func (c *Cache) AccountID() string {
	return c.accountID
}

// sweep takes away what a program left that was ended in the middle of an upload. Not what may still be coming in.
func (c *Cache) sweep() {
	left, _ := filepath.Glob(filepath.Join(c.dir, ".tmp", "upload-*"))
	for _, path := range left {
		if info, err := os.Lstat(path); err == nil && time.Since(info.ModTime()) > time.Hour {
			_ = os.Remove(path)
		}
	}
}

// Put streams content from r into a temporary file, computes its SHA-256 hash,
// detects a safe MIME type and extension, deduplicates existing blobs, and
// atomically renames the file into place with mode 0600.
func (c *Cache) Put(r io.Reader, mimeHint, fileNameHint string) (BlobInfo, error) {
	if r == nil {
		return BlobInfo{}, errors.New("media: nil reader")
	}

	tmpDir := filepath.Join(c.dir, ".tmp")
	if err := os.MkdirAll(tmpDir, 0o700); err != nil {
		return BlobInfo{}, fmt.Errorf("media: mkdir tmp: %w", err)
	}

	tmpFile, err := os.CreateTemp(tmpDir, "upload-*")
	if err != nil {
		return BlobInfo{}, fmt.Errorf("media: create temp file: %w", err)
	}
	tmpPath := tmpFile.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	hasher := sha256.New()
	var sniff [512]byte
	sniffed := 0
	var total int64

	buf := make([]byte, 32*1024)
	for {
		n, readErr := r.Read(buf)
		if n > 0 {
			if sniffed < len(sniff) {
				copied := copy(sniff[sniffed:], buf[:n])
				sniffed += copied
			}
			hasher.Write(buf[:n])
			wn, writeErr := tmpFile.Write(buf[:n])
			total += int64(wn)
			if writeErr != nil {
				_ = tmpFile.Close()
				return BlobInfo{}, fmt.Errorf("media: write temp file: %w", writeErr)
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			_ = tmpFile.Close()
			return BlobInfo{}, fmt.Errorf("media: read source: %w", readErr)
		}
	}

	if err := tmpFile.Chmod(0o600); err != nil {
		_ = tmpFile.Close()
		return BlobInfo{}, fmt.Errorf("media: chmod temp file: %w", err)
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return BlobInfo{}, fmt.Errorf("media: sync temp file: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return BlobInfo{}, fmt.Errorf("media: close temp file: %w", err)
	}

	digest := hex.EncodeToString(hasher.Sum(nil))
	detectedMime, ext := detectSafeMimeAndExt(sniff[:sniffed], mimeHint, fileNameHint)

	destPath, err := c.resolveBlobPath(digest, ext)
	if err != nil {
		return BlobInfo{}, err
	}

	// Deduplicate if blob already exists with matching content hash.
	if st, statErr := os.Stat(destPath); statErr == nil && st.Mode().IsRegular() {
		return BlobInfo{
			SHA256:       digest,
			Ext:          ext,
			MimeType:     detectedMime,
			SizeBytes:    st.Size(),
			Path:         destPath,
			Deduplicated: true,
		}, nil
	}

	if err := os.MkdirAll(filepath.Dir(destPath), 0o700); err != nil {
		return BlobInfo{}, fmt.Errorf("media: mkdir shard: %w", err)
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		return BlobInfo{}, fmt.Errorf("media: atomic rename: %w", err)
	}
	cleanup = false

	return BlobInfo{
		SHA256:       digest,
		Ext:          ext,
		MimeType:     detectedMime,
		SizeBytes:    total,
		Path:         destPath,
		Deduplicated: false,
	}, nil
}

// PutBytes is a convenience wrapper around Put for in-memory payloads.
func (c *Cache) PutBytes(data []byte, mimeHint, fileNameHint string) (BlobInfo, error) {
	return c.Put(bytes.NewReader(data), mimeHint, fileNameHint)
}

// Path validates digest and ext and returns the absolute path to the blob.
// Returns ErrNotFound if the blob is not present on disk.
func (c *Cache) Path(digest, ext string) (string, error) {
	p, err := c.resolveBlobPath(digest, ext)
	if err != nil {
		return "", err
	}
	st, err := os.Stat(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", ErrNotFound
		}
		return "", err
	}
	if !st.Mode().IsRegular() {
		return "", ErrNotFound
	}
	return p, nil
}

// FindByHash locates a stored blob matching digest regardless of extension.
func (c *Cache) FindByHash(digest string) (BlobInfo, error) {
	digest = strings.ToLower(strings.TrimSpace(digest))
	if !safeSHA256Regex.MatchString(digest) {
		return BlobInfo{}, ErrInvalidHash
	}
	shardDir := filepath.Join(c.dir, digest[:2])
	if !isSubpath(c.dir, shardDir) {
		return BlobInfo{}, ErrPathTraversal
	}
	entries, err := os.ReadDir(shardDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return BlobInfo{}, ErrNotFound
		}
		return BlobInfo{}, err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if name == digest || strings.HasPrefix(name, digest+".") {
			ext := strings.TrimPrefix(name, digest)
			p := filepath.Join(shardDir, name)
			if !isSubpath(c.dir, p) {
				return BlobInfo{}, ErrPathTraversal
			}
			info, err := entry.Info()
			if err != nil {
				return BlobInfo{}, err
			}
			mimeType := extToMime[strings.ToLower(ext)]
			if mimeType == "" {
				mimeType = "application/octet-stream"
			}
			return BlobInfo{
				SHA256:    digest,
				Ext:       ext,
				MimeType:  mimeType,
				SizeBytes: info.Size(),
				Path:      p,
			}, nil
		}
	}
	return BlobInfo{}, ErrNotFound
}

// Exists checks whether a blob with the given digest and extension exists.
func (c *Cache) Exists(digest, ext string) bool {
	_, err := c.Path(digest, ext)
	return err == nil
}

// Open opens a stored blob for reading.
func (c *Cache) Open(digest, ext string) (*os.File, error) {
	p, err := c.Path(digest, ext)
	if err != nil {
		return nil, err
	}
	return os.Open(p)
}

// Delete removes a stored blob by digest and extension.
func (c *Cache) Delete(digest, ext string) error {
	p, err := c.resolveBlobPath(digest, ext)
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ErrNotFound
		}
		return err
	}
	return nil
}

// TotalSize returns the total bytes and count of persisted media blobs (excluding .tmp).
func (c *Cache) TotalSize() (totalBytes int64, count int, err error) {
	err = filepath.WalkDir(c.dir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			if path != c.dir && d.Name() == ".tmp" {
				return filepath.SkipDir
			}
			return nil
		}
		info, infoErr := d.Info()
		if infoErr != nil {
			return infoErr
		}
		if info.Mode().IsRegular() {
			totalBytes += info.Size()
			count++
		}
		return nil
	})
	return totalBytes, count, err
}

func (c *Cache) resolveBlobPath(digest, ext string) (string, error) {
	digest = strings.ToLower(strings.TrimSpace(digest))
	if !safeSHA256Regex.MatchString(digest) {
		return "", fmt.Errorf("%w: %q", ErrInvalidHash, digest)
	}
	if ext != "" {
		ext = strings.ToLower(strings.TrimSpace(ext))
		if !safeExtRegex.MatchString(ext) {
			return "", fmt.Errorf("%w: %q", ErrInvalidExtension, ext)
		}
	}
	shard := digest[:2]
	target := filepath.Join(c.dir, shard, digest+ext)
	if !isSubpath(c.dir, target) {
		return "", ErrPathTraversal
	}
	return target, nil
}

func isSubpath(base, target string) bool {
	rel, err := filepath.Rel(base, target)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func normalizeMime(raw string) string {
	raw = strings.ToLower(strings.TrimSpace(raw))
	if idx := strings.IndexByte(raw, ';'); idx >= 0 {
		raw = strings.TrimSpace(raw[:idx])
	}
	return raw
}

func detectSafeMimeAndExt(head []byte, mimeHint, fileNameHint string) (string, string) {
	// 1. Trust explicit allowlisted MIME hint when provided (e.g., WhatsApp decrypted payload).
	hintMime := normalizeMime(mimeHint)
	if ext, ok := mimeToExt[hintMime]; ok && hintMime != "application/octet-stream" {
		return hintMime, ext
	}

	// 2. Fall back to allowlisted file extension hint if safe.
	if fileNameHint != "" {
		baseExt := strings.ToLower(filepath.Ext(filepath.Base(fileNameHint)))
		if mimeType, ok := extToMime[baseExt]; ok && baseExt != ".bin" {
			return normalizeMime(mimeType), baseExt
		}
	}

	// 3. Sniff content bytes safely (avoid turning untrusted HTML/SVG into executable extensions).
	if len(head) > 0 {
		sniffed := normalizeMime(http.DetectContentType(head))
		if ext, ok := mimeToExt[sniffed]; ok && sniffed != "application/octet-stream" {
			return sniffed, ext
		}
	}

	return "application/octet-stream", ".bin"
}
