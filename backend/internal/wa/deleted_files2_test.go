package wa

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func del(t *testing.T, m *Manager, id string) {
	t.Helper()
	if _, err := m.DeleteMessage(context.Background(), "acc", annaJID.String(), id, "me"); err != nil {
		t.Fatal(err)
	}
}
func onDisk(acc *managedAccount) int { _, n, _ := acc.media.TotalSize(); return n }

func TestTheSameFileUnderTwoNamesGoes(t *testing.T) {
	m, acc, p := pretend(t)
	loaded(t, m, p, "F1") // .jpg
	if _, err := m.Upload("acc", strings.NewReader("from WhatsApp"), "application/pdf", "a.pdf"); err != nil {
		t.Fatal(err)
	}
	acc.handed.Clear()
	del(t, m, "F1")
	time.Sleep(200 * time.Millisecond)
	m.dropFiles(acc)
	time.Sleep(200 * time.Millisecond)
	l, _ := acc.store.LeavingFiles()
	if n := onDisk(acc); n != 0 {
		t.Fatalf("%d left on the disk, list %v", n, l)
	}
}
func TestAFileHandedOverWhileItIsDeletedStays(t *testing.T) {
	m, acc, p := pretend(t)
	loaded(t, m, p, "F1")
	acc.dropping.Lock() // another file is being written down
	del(t, m, "F1")
	time.Sleep(100 * time.Millisecond)
	up := make(chan string, 1)
	go func() {
		b, _ := m.Upload("acc", strings.NewReader("from WhatsApp"), "image/jpeg", "a.jpg")
		up <- b.SHA256
	}()
	time.Sleep(100 * time.Millisecond)
	acc.dropping.Unlock()
	sha := <-up
	time.Sleep(200 * time.Millisecond)
	_, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Kind: domain.MessageKindImage,
		Media: &domain.MediaAttachment{MediaID: sha, Kind: "image", MimeType: "image/jpeg"}})
	if err != nil {
		t.Fatal(err)
	}
}
func TestAStatusThatGoesLeavesAFileHandedOver(t *testing.T) {
	m, acc, _ := pretend(t)
	b, err := m.Upload("acc", strings.NewReader("pic"), "image/jpeg", "a.jpg")
	if err != nil {
		t.Fatal(err)
	}
	var s domain.StatusPost
	s.ID, s.CreatedAt = "S1", domain.FormatTimestamp(time.Now())
	if _, err := acc.store.AddStatus(s, b.SHA256); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Upload("acc", strings.NewReader("pic"), "image/jpeg", "a.jpg"); err != nil { // the same picture for a chat
		t.Fatal(err)
	}
	_ = m.dropStatus(acc, "S1")
	if _, err := acc.media.FindByHash(b.SHA256); err != nil {
		t.Fatal("handed over for a message, and gone")
	}
}
func TestTheFileOfAStatusIsTriedAgain(t *testing.T) {
	m, acc, _ := pretend(t)
	b, _ := m.Upload("acc", strings.NewReader("pic"), "image/jpeg", "a.jpg")
	acc.handed.Clear()
	var s domain.StatusPost
	s.ID, s.CreatedAt = "S1", domain.FormatTimestamp(time.Now())
	_, _ = acc.store.AddStatus(s, b.SHA256)
	d := filepath.Dir(b.Path)
	_ = os.Chmod(d, 0o500)
	_ = m.dropStatus(acc, "S1")
	_ = os.Chmod(d, 0o700)
	m.dropFiles(acc)
	time.Sleep(200 * time.Millisecond)
	if here(b.Path) {
		t.Fatal("never tried again")
	}
}
func TestTheFileOfAViewOncePhotoIsTriedAgain(t *testing.T) {
	m, acc, p := pretend(t)
	b, _ := m.Upload("acc", strings.NewReader("secret pic"), "image/jpeg", "a.jpg")
	d := filepath.Dir(b.Path)
	_ = os.Chmod(d, 0o500)
	_, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Kind: domain.MessageKindImage, ViewOnce: true,
		Media: &domain.MediaAttachment{MediaID: b.SHA256, Kind: "image", MimeType: "image/jpeg"}})
	if err != nil {
		t.Fatal(err)
	}
	until(t, "sent", func() bool { return len(p.got(&p.sent)) == 1 })
	time.Sleep(200 * time.Millisecond)
	_ = os.Chmod(d, 0o700)
	m.dropFiles(acc)
	time.Sleep(200 * time.Millisecond)
	if here(b.Path) {
		t.Fatal("a view-once photo stays on the disk")
	}
}
func TestAFileStaysWhenAChatGetsItsNumber(t *testing.T) {
	m, acc, p := pretend(t)
	path := loaded(t, m, p, "F1")
	if _, err := m.Upload("acc", strings.NewReader("own"), "image/jpeg", "a.jpg"); err != nil {
		t.Fatal(err)
	}
	p.handleEvent(event(bobL, bobL, false, "B1", photo()))
	if _, _, _, err := m.File(context.Background(), "acc", "B1"); err != nil {
		t.Fatal(err)
	}
	e := event(bobL, bobL, false, "B2", says("x"))
	e.Info.SenderAlt = bobN
	p.handleEvent(e)
	del(t, m, "F1")
	stays(t, m, acc, path)
	if err := m.ClearChat("acc", bobN.String()); err != nil {
		t.Fatal(err)
	}
	goes(t, path)
}

func many(t *testing.T, acc *managedAccount, n int) {
	var b []domain.MessageRecord
	for i := range n {
		s := sha256.Sum256([]byte(fmt.Sprint(i)))
		h := hex.EncodeToString(s[:])
		d := filepath.Join(acc.media.Dir(), h[:2])
		_ = os.MkdirAll(d, 0o700)
		if err := os.WriteFile(filepath.Join(d, h+".jpg"), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		b = append(b, domain.MessageRecord{ID: fmt.Sprint("p", i), ChatID: annaJID.String(), Kind: domain.MessageKindImage, CreatedAt: nowISO(), Media: &domain.MediaAttachment{MediaID: h}})
	}
	if err := acc.store.UpsertMessagesBatch(b); err != nil {
		t.Fatal(err)
	}
}
func TestTheSamePictureHandedOverTwice(t *testing.T) {
	m, _, _ := pretend(t)
	send := func(sha string) (domain.MessageRecord, error) {
		return m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Kind: domain.MessageKindImage,
			Media: &domain.MediaAttachment{MediaID: sha, Kind: "image", MimeType: "image/jpeg"}})
	}
	b, _ := m.Upload("acc", strings.NewReader("pic"), "image/jpeg", "a.jpg")
	_, _ = m.Upload("acc", strings.NewReader("pic"), "image/jpeg", "a.jpg") // for a second message
	one, err := send(b.SHA256)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond)
	del(t, m, one.ID)
	time.Sleep(200 * time.Millisecond)
	if _, err := send(b.SHA256); err != nil {
		t.Fatal(err)
	}
}
func TestABackupWhileFilesAreDeleted(t *testing.T) {
	m, acc, _ := pretend(t)
	for i := range 5 {
		many(t, acc, 5000)
		go func() { time.Sleep(time.Duration(i*60) * time.Millisecond); _ = m.ClearChat("acc", annaJID.String()) }()
		if _, err := m.CreateBackup("acc", false, true, ""); err != nil {
			t.Fatalf("round %d, %d files left: %v", i, onDisk(acc), err)
		}
		until(t, "gone", func() bool { return onDisk(acc) == 0 })
	}
}

func TestAFileHandedOverAndNeverSentGoes(t *testing.T) {
	m, acc, _ := pretend(t)
	b, err := m.Upload("acc", strings.NewReader("pic"), "image/jpeg", "a.jpg")
	if err != nil {
		t.Fatal(err)
	}
	stays(t, m, acc, b.Path)
	acc.handed.Store(b.SHA256, time.Now().Add(-time.Hour))
	m.dropFiles(acc)
	goes(t, b.Path)
}
