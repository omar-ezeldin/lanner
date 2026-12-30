package wa

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func photo() *waE2E.Message {
	return &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), DirectPath: proto.String("/x"), MediaKey: []byte("k"), FileLength: proto.Uint64(9)}}
}

// A photo that is on the disk; every one of them is the same file.
func loaded(t *testing.T, m *Manager, phone *pretendPhone, id string) string {
	t.Helper()
	phone.handleEvent(event(annaJID, annaJID, false, id, photo()))
	path, _, _, err := m.File(context.Background(), "acc", id)
	if err != nil {
		t.Fatal(err)
	}
	return path
}

func here(path string) bool { _, err := os.Stat(path); return err == nil }

func goes(t *testing.T, path string) {
	t.Helper()
	until(t, "the file is still on the disk", func() bool { return !here(path) })
}

func stays(t *testing.T, m *Manager, acc *managedAccount, path string) {
	t.Helper()
	m.dropFiles(acc)
	time.Sleep(80 * time.Millisecond)
	if !here(path) {
		t.Fatal("a file that is still used was deleted")
	}
}

func TestAFileGoesWithItsMessage(t *testing.T) {
	chat := annaJID.String()
	for name, remove := range map[string]func(m *Manager, p *pretendPhone) error{
		"for me": func(m *Manager, _ *pretendPhone) error {
			_, err := m.DeleteMessage(context.Background(), "acc", chat, "F1", "me")
			return err
		},
		"taken back by the sender": func(_ *Manager, p *pretendPhone) error {
			p.handleEvent(change("F1", waE2E.ProtocolMessage_REVOKE, nil))
			return nil
		},
		"chat emptied": func(m *Manager, _ *pretendPhone) error { return m.ClearChat("acc", chat) },
		"chat deleted on the phone": func(_ *Manager, p *pretendPhone) error {
			p.callbacks.OnChatGone(chat, true, "")
			return nil
		},
	} {
		t.Run(name, func(t *testing.T) {
			m, _, p := pretend(t)
			path := loaded(t, m, p, "F1")
			if err := remove(m, p); err != nil {
				t.Fatal(err)
			}
			goes(t, path)
		})
	}
}

func TestAFileStaysWhileAnotherMessageHasIt(t *testing.T) {
	m, acc, p := pretend(t)
	path := loaded(t, m, p, "F1")
	loaded(t, m, p, "F2")
	remove := func(id string) {
		if _, err := m.DeleteMessage(context.Background(), "acc", annaJID.String(), id, "me"); err != nil {
			t.Fatal(err)
		}
	}
	remove("F1")
	stays(t, m, acc, path)
	remove("F2")
	goes(t, path)
}

func TestAFileJustHandedOverStays(t *testing.T) {
	m, acc, p := pretend(t)
	path := loaded(t, m, p, "F1")
	if _, err := m.Upload("acc", strings.NewReader("from WhatsApp"), "image/jpeg", "a.jpg"); err != nil {
		t.Fatal(err)
	}
	if _, err := m.DeleteMessage(context.Background(), "acc", annaJID.String(), "F1", "me"); err != nil {
		t.Fatal(err)
	}
	stays(t, m, acc, path)
	// Never sent: some time later it goes too
	acc.handed.Range(func(k, _ any) bool { acc.handed.Store(k, time.Now().Add(-time.Hour)); return true })
	m.dropFiles(acc)
	goes(t, path)
}

type slowFile struct {
	*pretendPhone
	go_ chan struct{}
}

func (s slowFile) Download(context.Context, domain.MessageRecord, []byte) ([]byte, error) {
	<-s.go_
	return []byte("from WhatsApp"), nil
}

func TestAFileThatComesAfterItsMessageIsDeletedGoes(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(event(annaJID, annaJID, false, "F1", photo()))
	slow := slowFile{p, make(chan struct{})}
	acc.mu.Lock()
	acc.client = slow
	acc.mu.Unlock()
	came := make(chan error)
	go func() { _, _, _, err := m.File(context.Background(), "acc", "F1"); came <- err }()
	time.Sleep(50 * time.Millisecond)
	if _, err := m.DeleteMessage(context.Background(), "acc", annaJID.String(), "F1", "me"); err != nil {
		t.Fatal(err)
	}
	close(slow.go_)
	if err := <-came; err == nil {
		t.Fatal("a deleted file was handed out")
	}
	until(t, "the file is still on the disk", func() bool { _, n, err := acc.media.TotalSize(); return err == nil && n == 0 })
}

// What couldn't be deleted, like a video that is playing, is tried again.
func TestAFileThatCouldNotGoIsTriedAgain(t *testing.T) {
	m, acc, p := pretend(t)
	path := loaded(t, m, p, "F1")
	acc.dropping.Lock() // as if the program ended before it got to it
	if _, err := m.DeleteMessage(context.Background(), "acc", annaJID.String(), "F1", "me"); err != nil {
		t.Fatal(err)
	}
	if list, err := acc.store.LeavingFiles(); err != nil || len(list) != 1 {
		t.Fatal(list, err)
	}
	acc.dropping.Unlock()
	goes(t, path)
	until(t, "still on the list", func() bool { list, err := acc.store.LeavingFiles(); return err == nil && len(list) == 0 })
}
