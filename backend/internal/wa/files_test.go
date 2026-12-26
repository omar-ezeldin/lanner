package wa

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

type noFiles struct{ *pretendPhone }

func (noFiles) Download(context.Context, domain.MessageRecord, []byte) ([]byte, error) {
	return nil, errors.New("gone")
}

// Whoever asks for a file that isn't here, the window hears where it begins and how it ends.
func TestAFileThatComesIsHeardOf(t *testing.T) {
	m, acc, phone := pretend(t)
	for _, id := range []string{"F1", "F2"} {
		phone.handleEvent(event(annaJID, annaJID, false, id, &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
			Mimetype: proto.String("image/jpeg"), DirectPath: proto.String("/x"), MediaKey: []byte("k"), FileLength: proto.Uint64(9)}}))
	}
	var heard []string
	defer m.Subscribe(func(e domain.TransportEvent) {
		if e.Type == "message.progress" {
			heard = append(heard, fmt.Sprint(e.MessageID, " ", *e.Progress, " ", e.Incoming, " ", e.Error != ""))
		}
	})()
	if _, _, _, err := m.File(context.Background(), "acc", "F1"); err != nil {
		t.Fatal(err)
	}
	// Here now: nothing comes any more
	if _, _, _, err := m.File(context.Background(), "acc", "F1"); err != nil {
		t.Fatal(err)
	}
	acc.mu.Lock()
	acc.client = noFiles{phone}
	acc.mu.Unlock()
	if _, _, _, err := m.File(context.Background(), "acc", "F2"); err == nil {
		t.Fatal("came")
	}
	if want := []string{"F1 0 true false", "F1 100 true false", "F2 0 true false", "F2 0 true true"}; !slices.Equal(heard, want) {
		t.Fatal(heard)
	}
}
