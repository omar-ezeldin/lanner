package backup

import (
	"archive/zip"
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/argon2"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

const (
	// Magic bytes and format version matching docs/database.md.
	envelopeMagic   = "LNRB"
	envelopeVersion = byte(0x01)
	// Header layout:
	//   [4] magic ("LNRB")
	//   [1] version (0x01)
	//   [4] argon2id time (uint32 BE)
	//   [4] argon2id memoryKiB (uint32 BE)
	//   [1] argon2id threads (uint8)
	//   [16] salt
	//   [12] nonce
	envelopeHeaderLen = 4 + 1 + 4 + 4 + 1 + 16 + 12

	defaultArgonTime    uint32 = 2
	defaultArgonMemKiB  uint32 = 64 * 1024 // 64 MiB
	defaultArgonThreads uint8  = 4
	saltLen                    = 16
	nonceLen                   = 12
	keyLen                     = 32

	manifestVersion = 1
)

var (
	// ErrPassphraseRequired is returned when encrypting or decrypting without a passphrase.
	ErrPassphraseRequired = errors.New("backup: passphrase required")
	// ErrInvalidEnvelope indicates a malformed or unsupported encrypted backup header.
	ErrInvalidEnvelope = errors.New("backup: invalid encrypted envelope")
	// ErrDecryptFailed indicates wrong passphrase or tampered ciphertext/header.
	ErrDecryptFailed = errors.New("backup: decryption failed (wrong passphrase or corrupted archive)")
	// ErrChecksumMismatch indicates a corrupted archive entry failed SHA-256 verification.
	ErrChecksumMismatch = errors.New("backup: archive entry checksum mismatch")

	unsafeFileChars = regexp.MustCompile(`[^A-Za-z0-9._-]+`)
)

// ProgressFunc receives backup lifecycle updates (progress 0 -> 25 -> 60 -> 90 -> 100).
type ProgressFunc func(phase domain.BackupPhase, progress int)

// Options configures backup archive creation.
type Options struct {
	AccountName   string
	OutputDir     string
	Encrypted     bool
	IncludesMedia bool
	Passphrase    string
	MediaCache    *media.Cache
	OnProgress    ProgressFunc
}

// Manifest is embedded at manifest.json inside every .lanner-backup archive.
type Manifest struct {
	SchemaVersion int               `json:"schemaVersion"`
	BackupID      string            `json:"backupId"`
	AccountID     string            `json:"accountId"`
	AccountName   string            `json:"accountName"`
	ChatCount     int               `json:"chatCount"`
	MessageCount  int               `json:"messageCount"`
	MediaCount    int               `json:"mediaCount"`
	IncludesMedia bool              `json:"includesMedia"`
	CreatedAt     string            `json:"createdAt"`
	Checksums     map[string]string `json:"checksums"`
}

func emitProgress(cb ProgressFunc, phase domain.BackupPhase, progress int) {
	if cb != nil {
		cb(phase, progress)
	}
}

// Create produces an atomic point-in-time .lanner-backup archive from st using
// SQLite VACUUM INTO, optionally wraps it in an Argon2id + AES-256-GCM envelope,
// verifies checksums, and records backup metadata in st.
func Create(st *store.AccountStore, opts Options) (domain.BackupInfo, error) {
	if st == nil {
		return domain.BackupInfo{}, errors.New("backup: nil store")
	}
	if opts.Encrypted && opts.Passphrase == "" {
		return domain.BackupInfo{}, ErrPassphraseRequired
	}
	if opts.OutputDir == "" {
		opts.OutputDir = filepath.Join(st.AccountDir(), "backups")
	}
	if opts.AccountName == "" {
		opts.AccountName = st.AccountID()
	}
	if err := os.MkdirAll(opts.OutputDir, 0o700); err != nil {
		return domain.BackupInfo{}, fmt.Errorf("backup: mkdir output dir: %w", err)
	}

	backupID := "bkp-" + uuid.NewString()
	createdAt := domain.NowISO()

	emitProgress(opts.OnProgress, domain.BackupPhaseSnapshotting, 0)

	tmpDir, err := os.MkdirTemp("", "lanner-backup-*")
	if err != nil {
		return domain.BackupInfo{}, fmt.Errorf("backup: create temp dir: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	snapDBPath := filepath.Join(tmpDir, "messages.db")
	if err := st.SnapshotInto(snapDBPath); err != nil {
		return domain.BackupInfo{}, err
	}

	chatCount, messageCount, mediaCount, err := st.Stats()
	if err != nil {
		return domain.BackupInfo{}, fmt.Errorf("backup: stats: %w", err)
	}

	emitProgress(opts.OnProgress, domain.BackupPhaseSnapshotting, 25)

	// Stream the zip archive directly to a temp file in tmpDir to avoid holding
	// the entire archive in memory during backup creation.
	zipPath := filepath.Join(tmpDir, "archive.zip")
	zipFile, err := os.OpenFile(zipPath, os.O_CREATE|os.O_RDWR|os.O_TRUNC, 0o600)
	if err != nil {
		return domain.BackupInfo{}, fmt.Errorf("backup: create temp zip: %w", err)
	}
	zw := zip.NewWriter(zipFile)
	checksums := make(map[string]string)

	// 1. Add messages.db snapshot.
	dbSum, err := addFileToZip(zw, snapDBPath, "messages.db")
	if err != nil {
		_ = zw.Close()
		_ = zipFile.Close()
		return domain.BackupInfo{}, err
	}
	checksums["messages.db"] = dbSum

	// 2. Optionally bundle cached media blobs.
	mediaFilesIncluded := 0
	if opts.IncludesMedia && opts.MediaCache != nil {
		mediaDir := opts.MediaCache.Dir()
		err := filepath.WalkDir(mediaDir, func(path string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				if path != mediaDir && errors.Is(walkErr, fs.ErrNotExist) {
					return nil
				}
				return walkErr
			}
			if d.IsDir() {
				if path != mediaDir && d.Name() == ".tmp" {
					return filepath.SkipDir
				}
				return nil
			}
			rel, relErr := filepath.Rel(mediaDir, path)
			if relErr != nil {
				return relErr
			}
			archiveName := "media/" + filepath.ToSlash(rel)
			sum, addErr := addFileToZip(zw, path, archiveName)
			if errors.Is(addErr, fs.ErrNotExist) {
				return nil // its message was deleted a moment ago
			}
			if addErr != nil {
				return addErr
			}
			checksums[archiveName] = sum
			mediaFilesIncluded++
			return nil
		})
		if err != nil {
			_ = zw.Close()
			_ = zipFile.Close()
			return domain.BackupInfo{}, fmt.Errorf("backup: bundle media: %w", err)
		}
	}

	if mediaFilesIncluded > mediaCount {
		mediaCount = mediaFilesIncluded
	}

	// 3. Write manifest.json.
	manifest := Manifest{
		SchemaVersion: manifestVersion,
		BackupID:      backupID,
		AccountID:     st.AccountID(),
		AccountName:   opts.AccountName,
		ChatCount:     chatCount,
		MessageCount:  messageCount,
		MediaCount:    mediaCount,
		IncludesMedia: opts.IncludesMedia,
		CreatedAt:     createdAt,
		Checksums:     checksums,
	}
	manifestBytes, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		_ = zw.Close()
		_ = zipFile.Close()
		return domain.BackupInfo{}, err
	}
	mw, err := zw.Create("manifest.json")
	if err != nil {
		_ = zw.Close()
		_ = zipFile.Close()
		return domain.BackupInfo{}, err
	}
	if _, err := mw.Write(manifestBytes); err != nil {
		_ = zw.Close()
		_ = zipFile.Close()
		return domain.BackupInfo{}, err
	}
	if err := zw.Close(); err != nil {
		_ = zipFile.Close()
		return domain.BackupInfo{}, fmt.Errorf("backup: finalize zip: %w", err)
	}
	if err := zipFile.Close(); err != nil {
		return domain.BackupInfo{}, fmt.Errorf("backup: close temp zip: %w", err)
	}

	emitProgress(opts.OnProgress, domain.BackupPhaseEncrypting, 60)

	safeAccount := sanitizeFilePart(st.AccountID())
	shortID := backupID[len(backupID)-8:]
	fileName := fmt.Sprintf("lanner-%s-%s-%s.lanner-backup", safeAccount, time.Now().UTC().Format("20060102-150405"), shortID)
	destPath := filepath.Join(opts.OutputDir, fileName)

	var (
		sizeBytes int64
		shaHex    string
	)
	if opts.Encrypted {
		plaintext, err := os.ReadFile(zipPath)
		if err != nil {
			return domain.BackupInfo{}, fmt.Errorf("backup: read temp zip: %w", err)
		}
		sealed, err := EncryptEnvelope(plaintext, opts.Passphrase)
		plaintext = nil
		if err != nil {
			return domain.BackupInfo{}, err
		}

		emitProgress(opts.OnProgress, domain.BackupPhaseVerifying, 90)

		// Verify archive round-trip checksums before committing to final filename.
		if _, err := VerifyBytes(sealed, opts.Passphrase); err != nil {
			return domain.BackupInfo{}, err
		}
		if err := atomicWriteFile(destPath, sealed, 0o600); err != nil {
			return domain.BackupInfo{}, err
		}
		sizeBytes = int64(len(sealed))
		sum := sha256.Sum256(sealed)
		shaHex = hex.EncodeToString(sum[:])
	} else {
		emitProgress(opts.OnProgress, domain.BackupPhaseVerifying, 90)

		// Stream-verify unencrypted archive directly from disk.
		if _, err := VerifyFile(zipPath, ""); err != nil {
			return domain.BackupInfo{}, err
		}
		sizeBytes, shaHex, err = atomicCopyFile(zipPath, destPath, 0o600)
		if err != nil {
			return domain.BackupInfo{}, err
		}
	}

	info := domain.BackupInfo{
		ID:            backupID,
		AccountID:     st.AccountID(),
		AccountName:   opts.AccountName,
		FilePath:      destPath,
		SizeBytes:     sizeBytes,
		MessageCount:  messageCount,
		MediaCount:    mediaCount,
		ChatCount:     chatCount,
		Encrypted:     opts.Encrypted,
		IncludesMedia: opts.IncludesMedia,
		SHA256:        shaHex,
		CreatedAt:     createdAt,
	}

	if err := st.UpsertBackup(info); err != nil {
		return domain.BackupInfo{}, fmt.Errorf("backup: record metadata: %w", err)
	}

	emitProgress(opts.OnProgress, domain.BackupPhaseDone, 100)
	return info, nil
}

// EncryptEnvelope wraps plaintext in the versioned LNRB Argon2id + AES-256-GCM envelope.
func EncryptEnvelope(plaintext []byte, passphrase string) ([]byte, error) {
	if passphrase == "" {
		return nil, ErrPassphraseRequired
	}

	salt := make([]byte, saltLen)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return nil, fmt.Errorf("backup: generate salt: %w", err)
	}
	nonce := make([]byte, nonceLen)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, fmt.Errorf("backup: generate nonce: %w", err)
	}

	key := argon2.IDKey([]byte(passphrase), salt, defaultArgonTime, defaultArgonMemKiB, defaultArgonThreads, keyLen)
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("backup: aes init: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("backup: gcm init: %w", err)
	}

	header := make([]byte, envelopeHeaderLen)
	copy(header[0:4], envelopeMagic)
	header[4] = envelopeVersion
	binary.BigEndian.PutUint32(header[5:9], defaultArgonTime)
	binary.BigEndian.PutUint32(header[9:13], defaultArgonMemKiB)
	header[13] = defaultArgonThreads
	copy(header[14:30], salt)
	copy(header[30:42], nonce)

	// Bind header as AAD so tampering with KDF params/version/salt/nonce fails auth.
	sealed := gcm.Seal(header, nonce, plaintext, header)
	return sealed, nil
}

// DecryptEnvelope authenticates and decrypts an LNRB Argon2id + AES-256-GCM envelope.
func DecryptEnvelope(blob []byte, passphrase string) ([]byte, error) {
	if passphrase == "" {
		return nil, ErrPassphraseRequired
	}
	if len(blob) < envelopeHeaderLen+16 {
		return nil, ErrInvalidEnvelope
	}
	if string(blob[0:4]) != envelopeMagic {
		return nil, fmt.Errorf("%w: bad magic", ErrInvalidEnvelope)
	}
	if blob[4] != envelopeVersion {
		return nil, fmt.Errorf("%w: unsupported version %d", ErrInvalidEnvelope, blob[4])
	}

	argonTime := binary.BigEndian.Uint32(blob[5:9])
	argonMem := binary.BigEndian.Uint32(blob[9:13])
	argonThreads := blob[13]
	if argonTime == 0 || argonTime > 16 || argonMem < 8*1024 || argonMem > 512*1024 || argonThreads == 0 || argonThreads > 32 {
		return nil, fmt.Errorf("%w: out-of-range argon2id parameters", ErrInvalidEnvelope)
	}

	header := blob[:envelopeHeaderLen]
	salt := blob[14:30]
	nonce := blob[30:42]
	ciphertext := blob[envelopeHeaderLen:]

	key := argon2.IDKey([]byte(passphrase), salt, argonTime, argonMem, argonThreads, keyLen)
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("backup: aes init: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("backup: gcm init: %w", err)
	}

	plaintext, err := gcm.Open(nil, nonce, ciphertext, header)
	if err != nil {
		return nil, ErrDecryptFailed
	}
	return plaintext, nil
}

// IsEncrypted reports whether raw backup bytes begin with the LNRB magic header.
func IsEncrypted(raw []byte) bool {
	return len(raw) >= 4 && string(raw[0:4]) == envelopeMagic
}

// VerifyFile decrypts (when encrypted) and verifies all SHA-256 checksums inside a backup file.
func VerifyFile(filePath, passphrase string) (Manifest, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return Manifest{}, err
	}
	var magic [4]byte
	n, err := io.ReadFull(f, magic[:])
	_ = f.Close()
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return Manifest{}, err
	}
	if n == 4 && string(magic[:]) == envelopeMagic {
		raw, err := os.ReadFile(filePath)
		if err != nil {
			return Manifest{}, err
		}
		return VerifyBytes(raw, passphrase)
	}
	zr, err := zip.OpenReader(filePath)
	if err != nil {
		return Manifest{}, fmt.Errorf("backup: open zip: %w", err)
	}
	defer zr.Close()
	return verifyZipReader(&zr.Reader)
}

// VerifyBytes decrypts (when encrypted) and verifies all SHA-256 checksums in raw archive bytes.
func VerifyBytes(raw []byte, passphrase string) (Manifest, error) {
	zipBytes := raw
	if IsEncrypted(raw) {
		var err error
		zipBytes, err = DecryptEnvelope(raw, passphrase)
		if err != nil {
			return Manifest{}, err
		}
	}

	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		return Manifest{}, fmt.Errorf("backup: open zip: %w", err)
	}
	return verifyZipReader(zr)
}

func verifyZipReader(zr *zip.Reader) (Manifest, error) {
	files := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		files[f.Name] = f
	}

	mf, ok := files["manifest.json"]
	if !ok {
		return Manifest{}, errors.New("backup: missing manifest.json")
	}
	mr, err := mf.Open()
	if err != nil {
		return Manifest{}, err
	}
	var manifest Manifest
	decErr := json.NewDecoder(mr).Decode(&manifest)
	_ = mr.Close()
	if decErr != nil {
		return Manifest{}, fmt.Errorf("backup: decode manifest.json: %w", decErr)
	}

	for name, expectedSum := range manifest.Checksums {
		entry, exists := files[name]
		if !exists {
			return Manifest{}, fmt.Errorf("%w: missing entry %s", ErrChecksumMismatch, name)
		}
		rc, err := entry.Open()
		if err != nil {
			return Manifest{}, err
		}
		h := sha256.New()
		_, copyErr := io.Copy(h, rc)
		_ = rc.Close()
		if copyErr != nil {
			return Manifest{}, copyErr
		}
		got := hex.EncodeToString(h.Sum(nil))
		if got != expectedSum {
			return Manifest{}, fmt.Errorf("%w: %s got %s want %s", ErrChecksumMismatch, name, got, expectedSum)
		}
	}

	return manifest, nil
}

// --- Portable Per-Chat Exports (JSON / HTML) ---

type jsonChatExport struct {
	SchemaVersion int                      `json:"schemaVersion"`
	ExportedAt    string                   `json:"exportedAt"`
	AccountID     string                   `json:"accountId"`
	IncludeMedia  bool                     `json:"includeMedia"`
	Chat          domain.ChatSummary       `json:"chat"`
	Participants  []domain.ChatParticipant `json:"participants"`
	Messages      []domain.MessageRecord   `json:"messages"`
}

// ExportChat exports a single chat to a self-contained portable JSON or standalone HTML file.
func ExportChat(st *store.AccountStore, chatID, format, outDir string, includeMedia bool) (domain.ExportResult, error) {
	if st == nil {
		return domain.ExportResult{}, errors.New("backup: nil store")
	}
	format = strings.ToLower(strings.TrimSpace(format))
	if format != "json" && format != "html" {
		return domain.ExportResult{}, fmt.Errorf("%w: unsupported export format %q", store.ErrValidation, format)
	}

	details, err := st.GetChat(chatID)
	if err != nil {
		return domain.ExportResult{}, err
	}
	messages, err := st.AllMessagesForExport(chatID)
	if err != nil {
		return domain.ExportResult{}, err
	}

	createdAt := domain.NowISO()
	var content string
	if format == "json" {
		payload := jsonChatExport{
			SchemaVersion: 1,
			ExportedAt:    createdAt,
			AccountID:     st.AccountID(),
			IncludeMedia:  includeMedia,
			Chat:          details.ChatSummary,
			Participants:  details.Participants,
			Messages:      messages,
		}
		raw, err := json.MarshalIndent(payload, "", "  ")
		if err != nil {
			return domain.ExportResult{}, err
		}
		content = string(raw)
	} else {
		content = renderHTMLExport(details, messages, createdAt)
	}

	safeName := sanitizeFilePart(details.Title)
	if safeName == "" {
		safeName = sanitizeFilePart(chatID)
	}
	shortID := uuid.NewString()[:8]
	fileName := fmt.Sprintf("lanner-%s-%s-%s.%s", safeName, time.Now().UTC().Format("20060102-150405"), shortID, format)
	// Without a folder it is only in the answer: a copy in here would outlive the chat
	outputPath := ""
	if outDir != "" {
		if err := os.MkdirAll(outDir, 0o700); err != nil {
			return domain.ExportResult{}, fmt.Errorf("backup: mkdir export dir: %w", err)
		}
		outputPath = filepath.Join(outDir, fileName)
		if err := atomicWriteFile(outputPath, []byte(content), 0o600); err != nil {
			return domain.ExportResult{}, err
		}
	}
	data := []byte(content)

	return domain.ExportResult{
		OutputPath:    outputPath,
		FileName:      fileName,
		Format:        format,
		MessageCount:  len(messages),
		SizeBytes:     int64(len(data)),
		ExportContent: content,
		CreatedAt:     createdAt,
	}, nil
}

func renderHTMLExport(chat domain.ChatDetails, messages []domain.MessageRecord, exportedAt string) string {
	var b strings.Builder
	b.Grow(4096 + len(messages)*256)

	title := html.EscapeString(chat.Title)
	desc := html.EscapeString(chat.Description)
	exported := html.EscapeString(exportedAt)

	b.WriteString(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Lanner Export — ` + title + `</title>
<style>
  :root {
    --bg: #111110; --surface: #181816; --bubble: #21211E; --bubble-me: #152B24;
    --border: rgba(255,255,255,0.08); --text: #F4F3EE; --muted: #9C9B92; --accent: #10B981;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #F8F7F4; --surface: #FFFFFF; --bubble: #FFFFFF; --bubble-me: #ECFDF5;
      --border: #E9E6DF; --text: #1A1A18; --muted: #6C6B63; --accent: #059669;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; font-family: "Plus Jakarta Sans", "IBM Plex Sans Arabic", system-ui, sans-serif;
    background: var(--bg); color: var(--text); line-height: 1.5;
  }
  header {
    position: sticky; top: 0; background: var(--surface); border-bottom: 1px solid var(--border);
    padding: 16px 24px;
  }
  header h1 { margin: 0; font-size: 1.15rem; font-weight: 600; }
  header p { margin: 4px 0 0; font-size: 0.82rem; color: var(--muted); }
  main { max-width: 780px; margin: 0 auto; padding: 24px 16px 64px; display: flex; flex-direction: column; gap: 10px; }
  .date-divider {
    align-self: center; font-size: 0.72rem; color: var(--muted);
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 999px; padding: 3px 12px; margin: 12px 0 4px;
    font-variant-numeric: tabular-nums;
  }
  .msg {
    max-width: 80%; padding: 10px 14px; border-radius: 14px;
    background: var(--bubble); border: 1px solid var(--border);
    align-self: flex-start;
  }
  .msg.me { align-self: flex-end; background: var(--bubble-me); border-color: rgba(16,185,129,0.22); }
  .sender { font-size: 0.74rem; font-weight: 600; color: var(--accent); margin-bottom: 2px; }
  .body { white-space: pre-wrap; word-break: break-word; font-size: 0.94rem; }
  .deleted { font-style: italic; color: var(--muted); }
  .meta { margin-top: 4px; font-size: 0.7rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  .reactions { margin-top: 6px; display: flex; gap: 4px; flex-wrap: wrap; }
  .reaction { font-size: 0.75rem; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); }
  .poll { margin-top: 6px; padding: 8px 10px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border); }
  .poll-q { font-weight: 600; margin-bottom: 4px; }
  .poll-opt { font-size: 0.85rem; color: var(--muted); }
</style>
</head>
<body>
<header>
  <h1>` + title + `</h1>
  <p>` + desc + ` · Exported ` + exported + ` · ` + fmt.Sprintf("%d", len(messages)) + ` messages</p>
</header>
<main>
`)

	lastDate := ""
	for _, msg := range messages {
		datePart := msg.CreatedAt
		if len(datePart) >= 10 {
			datePart = datePart[:10]
		}
		if datePart != "" && datePart != lastDate {
			lastDate = datePart
			b.WriteString(`<div class="date-divider">` + html.EscapeString(datePart) + `</div>` + "\n")
		}

		cls := "msg"
		if msg.FromMe {
			cls = "msg me"
		}
		dir := "ltr"
		if msg.Dir == domain.TextDirectionRTL {
			dir = "rtl"
		}

		b.WriteString(`<article class="` + cls + `">`)
		if !msg.FromMe && msg.SenderName != "" {
			b.WriteString(`<div class="sender">` + html.EscapeString(msg.SenderName) + `</div>`)
		}
		if msg.Deleted {
			b.WriteString(`<div class="body deleted">This message was deleted</div>`)
		} else {
			if msg.Body != "" {
				b.WriteString(`<div class="body" dir="` + dir + `">` + html.EscapeString(msg.Body) + `</div>`)
			}
			if msg.Media != nil {
				label := msg.Media.FileName
				if label == "" {
					label = msg.Media.Kind + " attachment"
				}
				b.WriteString(`<div class="meta">Attachment: ` + html.EscapeString(label) + `</div>`)
				if safeHref := sanitizeHref(msg.Media.FullURL); safeHref != "" {
					b.WriteString(`<div class="meta"><a href="` + html.EscapeString(safeHref) + `" style="color:var(--accent)">Open media</a></div>`)
				}
			}
			if msg.Poll != nil {
				b.WriteString(`<div class="poll" dir="` + dir + `"><div class="poll-q">` + html.EscapeString(msg.Poll.Question) + `</div>`)
				for _, opt := range msg.Poll.Options {
					b.WriteString(fmt.Sprintf(`<div class="poll-opt">• %s (%d)</div>`, html.EscapeString(opt.Label), len(opt.VoterIDs)))
				}
				b.WriteString(`</div>`)
			}
		}
		if len(msg.Reactions) > 0 {
			b.WriteString(`<div class="reactions">`)
			for _, r := range msg.Reactions {
				b.WriteString(`<span class="reaction">` + html.EscapeString(r.Emoji) + `</span>`)
			}
			b.WriteString(`</div>`)
		}
		timeLabel := msg.CreatedAt
		if msg.EditedAt != "" {
			timeLabel += " · edited"
		}
		b.WriteString(`<div class="meta">` + html.EscapeString(timeLabel) + `</div>`)
		b.WriteString("</article>\n")
	}

	b.WriteString("</main>\n</body>\n</html>\n")
	return b.String()
}

func sanitizeHref(raw string) string {
	trimmed := strings.TrimSpace(raw)
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "./media/") {
		return trimmed
	}
	return ""
}

func sanitizeFilePart(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	s = unsafeFileChars.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-._")
	if len(s) > 48 {
		s = s[:48]
	}
	return s
}

func addFileToZip(zw *zip.Writer, srcPath, archiveName string) (string, error) {
	f, err := os.Open(srcPath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	w, err := zw.Create(archiveName)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	mw := io.MultiWriter(w, h)
	if _, err := io.Copy(mw, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func atomicCopyFile(srcPath, destPath string, perm os.FileMode) (int64, string, error) {
	src, err := os.Open(srcPath)
	if err != nil {
		return 0, "", err
	}
	defer src.Close()

	dir := filepath.Dir(destPath)
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return 0, "", err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, h), src)
	if err != nil {
		_ = tmp.Close()
		return 0, "", err
	}
	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		return 0, "", err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return 0, "", err
	}
	if err := tmp.Close(); err != nil {
		return 0, "", err
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		return 0, "", err
	}
	cleanup = false
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

func atomicWriteFile(destPath string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(destPath)
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		return err
	}
	cleanup = false
	return nil
}
