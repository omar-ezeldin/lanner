package backup

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

func seedTestStore(t *testing.T) (*store.AccountStore, *media.Cache) {
	t.Helper()
	root := t.TempDir()
	st, err := store.Open(root, "acc-test")
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	mc, err := media.Open(root, "acc-test")
	if err != nil {
		t.Fatalf("media.Open: %v", err)
	}
	blob, err := mc.PutBytes([]byte("fake-image-payload"), "image/webp", "cover.webp")
	if err != nil {
		t.Fatalf("mc.PutBytes: %v", err)
	}

	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID:             "chat-xss",
			AccountID:      "acc-test",
			Title:          "Team <script>alert(1)</script>",
			IsGroup:        true,
			LastActivityAt: "2026-12-20T12:00:00Z",
		},
		Description: "Project chat & notes",
		Participants: []domain.ChatParticipant{
			{ID: "me", DisplayName: "Omar", Role: "admin"},
			{ID: "u-akram", DisplayName: "Akram <b>", Role: "member"},
		},
	}); err != nil {
		t.Fatalf("UpsertChatDetails: %v", err)
	}

	msgs := []domain.MessageRecord{
		{
			ID: "m-1", ChatID: "chat-xss", AccountID: "acc-test",
			SenderID: "u-akram", SenderName: "Akram <b>",
			Kind: domain.MessageKindText,
			Body: `Hello <img src=x onerror="alert(1)"> & مرحباً`,
			Dir:  domain.TextDirectionLTR,
			Reactions: []domain.Reaction{
				{Emoji: "🔥", SenderID: "me", FromMe: true, UpdatedAt: "2026-12-20T12:01:00Z"},
			},
			CreatedAt: "2026-12-20T12:00:00Z",
		},
		{
			ID: "m-2", ChatID: "chat-xss", AccountID: "acc-test",
			SenderID: "me", SenderName: "Omar", FromMe: true,
			Kind: domain.MessageKindImage,
			Body: "تم رفع الصورة على السيرفر",
			Dir:  domain.TextDirectionRTL,
			Media: &domain.MediaAttachment{
				MediaID:   blob.SHA256,
				Kind:      "image",
				MimeType:  "image/webp",
				FileName:  "cover.webp",
				SizeBytes: blob.SizeBytes,
				FullURL:   "javascript:alert(1)",
			},
			CreatedAt: "2026-12-20T12:02:00Z",
		},
	}
	if err := st.UpsertMessagesBatch(msgs); err != nil {
		t.Fatalf("UpsertMessagesBatch: %v", err)
	}
	return st, mc
}

func TestEncryptedBackupRoundTripAndProgress(t *testing.T) {
	st, mc := seedTestStore(t)

	var steps []int
	var phases []domain.BackupPhase
	info, err := Create(st, Options{
		AccountName:   "Personal",
		Encrypted:     true,
		IncludesMedia: true,
		Passphrase:    "correct-horse-battery-staple",
		MediaCache:    mc,
		OnProgress: func(phase domain.BackupPhase, progress int) {
			phases = append(phases, phase)
			steps = append(steps, progress)
		},
	})
	if err != nil {
		t.Fatalf("Create encrypted backup: %v", err)
	}

	wantSteps := []int{0, 25, 60, 90, 100}
	if !reflect.DeepEqual(steps, wantSteps) {
		t.Fatalf("progress steps = %v, want %v (phases=%v)", steps, wantSteps, phases)
	}
	if !info.Encrypted || !info.IncludesMedia || info.MessageCount != 2 || info.ChatCount != 1 {
		t.Fatalf("unexpected BackupInfo: %+v", info)
	}

	raw, err := os.ReadFile(info.FilePath)
	if err != nil {
		t.Fatalf("ReadFile backup: %v", err)
	}
	if !IsEncrypted(raw) {
		t.Fatal("expected LNRB magic header on encrypted backup")
	}

	// Wrong passphrase must fail cleanly.
	if _, err := VerifyFile(info.FilePath, "wrong-passphrase"); !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("wrong passphrase err = %v, want ErrDecryptFailed", err)
	}

	// Header tampering must fail GCM AAD authentication.
	tampered := bytes.Clone(raw)
	tampered[15] ^= 0xFF // flip a salt bit
	if _, err := VerifyBytes(tampered, "correct-horse-battery-staple"); !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("tampered header err = %v, want ErrDecryptFailed", err)
	}

	// Right passphrase verifies every checksum including media/.
	manifest, err := VerifyFile(info.FilePath, "correct-horse-battery-staple")
	if err != nil {
		t.Fatalf("VerifyFile: %v", err)
	}
	if _, ok := manifest.Checksums["messages.db"]; !ok {
		t.Fatal("manifest missing messages.db checksum")
	}
	foundMedia := false
	for name := range manifest.Checksums {
		if strings.HasPrefix(name, "media/") {
			foundMedia = true
			break
		}
	}
	if !foundMedia {
		t.Fatalf("expected media entry in manifest checksums, got %v", manifest.Checksums)
	}

	// Metadata persisted in store.
	listed, err := st.ListBackups()
	if err != nil || len(listed) != 1 || listed[0].ID != info.ID {
		t.Fatalf("ListBackups = %+v, err=%v", listed, err)
	}
}

func TestExportChatJSONAndEscapedHTML(t *testing.T) {
	st, _ := seedTestStore(t)
	outDir := filepath.Join(t.TempDir(), "exports")

	jsonRes, err := ExportChat(st, "chat-xss", "json", outDir, false)
	if err != nil {
		t.Fatalf("ExportChat json: %v", err)
	}
	if jsonRes.Format != "json" || jsonRes.MessageCount != 2 {
		t.Fatalf("unexpected json result: %+v", jsonRes)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(jsonRes.ExportContent), &parsed); err != nil {
		t.Fatalf("invalid json export: %v", err)
	}

	htmlRes, err := ExportChat(st, "chat-xss", "html", outDir, false)
	if err != nil {
		t.Fatalf("ExportChat html: %v", err)
	}
	content := htmlRes.ExportContent
	if strings.Contains(content, "<script>alert(1)</script>") {
		t.Fatal("HTML export failed to escape <script> tag in chat title")
	}
	if strings.Contains(content, `<img src=x onerror="alert(1)">`) {
		t.Fatal("HTML export failed to escape <img> XSS payload in message body")
	}
	if strings.Contains(content, "javascript:alert(1)") {
		t.Fatal("HTML export failed to block javascript: href")
	}
	if !strings.Contains(content, "&lt;script&gt;alert(1)&lt;/script&gt;") {
		t.Fatal("expected escaped script tag text in HTML export")
	}
	if !strings.Contains(content, `dir="rtl"`) {
		t.Fatal("expected RTL attribute on Arabic message in HTML export")
	}
	if _, err := os.Stat(htmlRes.OutputPath); err != nil {
		t.Fatalf("export file missing on disk: %v", err)
	}
}

func TestBackupAndExportSameSecondNoCollision(t *testing.T) {
	st, mc := seedTestStore(t)
	bkpDir := filepath.Join(t.TempDir(), "backups")
	expDir := filepath.Join(t.TempDir(), "exports")

	// Create two unencrypted backups back-to-back (same second).
	b1, err := Create(st, Options{
		AccountName:   "Personal",
		OutputDir:     bkpDir,
		Encrypted:     false,
		IncludesMedia: true,
		MediaCache:    mc,
	})
	if err != nil {
		t.Fatalf("Create backup 1: %v", err)
	}
	b2, err := Create(st, Options{
		AccountName:   "Personal",
		OutputDir:     bkpDir,
		Encrypted:     false,
		IncludesMedia: true,
		MediaCache:    mc,
	})
	if err != nil {
		t.Fatalf("Create backup 2: %v", err)
	}

	if b1.FilePath == b2.FilePath {
		t.Fatalf("expected distinct backup file paths, both got %s", b1.FilePath)
	}
	if b1.SHA256 == b2.SHA256 {
		t.Fatalf("expected distinct backup checksums (unique manifest backupId), both got %s", b1.SHA256)
	}
	if _, err := os.Stat(b1.FilePath); err != nil {
		t.Fatalf("backup 1 missing on disk: %v", err)
	}
	if _, err := os.Stat(b2.FilePath); err != nil {
		t.Fatalf("backup 2 missing on disk: %v", err)
	}
	if _, err := VerifyFile(b1.FilePath, ""); err != nil {
		t.Fatalf("VerifyFile backup 1: %v", err)
	}
	if _, err := VerifyFile(b2.FilePath, ""); err != nil {
		t.Fatalf("VerifyFile backup 2: %v", err)
	}

	// Create two JSON and two HTML exports back-to-back (same second).
	j1, err := ExportChat(st, "chat-xss", "json", expDir, false)
	if err != nil {
		t.Fatalf("ExportChat json 1: %v", err)
	}
	j2, err := ExportChat(st, "chat-xss", "json", expDir, false)
	if err != nil {
		t.Fatalf("ExportChat json 2: %v", err)
	}
	if j1.OutputPath == j2.OutputPath {
		t.Fatalf("expected distinct JSON export paths, both got %s", j1.OutputPath)
	}
	if _, err := os.Stat(j1.OutputPath); err != nil {
		t.Fatalf("json export 1 missing on disk: %v", err)
	}
	if _, err := os.Stat(j2.OutputPath); err != nil {
		t.Fatalf("json export 2 missing on disk: %v", err)
	}

	h1, err := ExportChat(st, "chat-xss", "html", expDir, false)
	if err != nil {
		t.Fatalf("ExportChat html 1: %v", err)
	}
	h2, err := ExportChat(st, "chat-xss", "html", expDir, false)
	if err != nil {
		t.Fatalf("ExportChat html 2: %v", err)
	}
	if h1.OutputPath == h2.OutputPath {
		t.Fatalf("expected distinct HTML export paths, both got %s", h1.OutputPath)
	}
	if _, err := os.Stat(h1.OutputPath); err != nil {
		t.Fatalf("html export 1 missing on disk: %v", err)
	}
	if _, err := os.Stat(h2.OutputPath); err != nil {
		t.Fatalf("html export 2 missing on disk: %v", err)
	}
}
