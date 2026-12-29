package wa

import (
	"context"
	"encoding/hex"
	"errors"
	"os"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestAVideoNoteIsRound(t *testing.T) {
	_, acc, a := linkedPhone(t)
	video := &waE2E.VideoMessage{Mimetype: proto.String("video/mp4"), Width: proto.Uint32(480), Height: proto.Uint32(480), Seconds: proto.Uint32(9)}
	a.handleEvent(event(annaJID, annaJID, false, "R1", &waE2E.Message{PtvMessage: video}))
	a.handleEvent(event(annaJID, annaJID, false, "R2", &waE2E.Message{VideoMessage: video}))
	for id, want := range map[string]bool{"R1": true, "R2": false} {
		if msg, err := acc.store.GetMessage(id); err != nil || msg.Media == nil || msg.Media.Round != want || msg.Media.Kind != "video" {
			t.Fatalf("%s: %+v %v", id, msg.Media, err)
		}
	}
}

// slowSticker is a phone that takes its time to send a sticker again.
type slowSticker struct {
	*pretendPhone
	sent chan struct{}
}

func (p *slowSticker) StickerAgain(_ context.Context, _, _ []byte) ([]byte, error) {
	<-p.sent
	return []byte("again"), nil
}

func (p *slowSticker) Sticker(_ context.Context, raw []byte) ([]byte, error) {
	if string(raw) != "again" {
		return nil, whatsmeow.ErrMediaDownloadFailedWith410
	}
	return webpBy("Cats", "Ben"), nil
}

func TestASlowStickerIsAskedForAgain(t *testing.T) {
	m, acc, p := pretend(t)
	before := stickerPatience
	stickerPatience = 30 * time.Millisecond
	defer func() { stickerPatience = before }()
	slow := &slowSticker{pretendPhone: p, sent: make(chan struct{})}
	acc.mu.Lock()
	acc.client = slow
	acc.mu.Unlock()
	acc.keep(map[string]func(*keptSticker){"one": func(k *keptSticker) {
		*k = keptSticker{Raw: []byte("old"), SHA: hex.EncodeToString(make([]byte, 32)), Favorite: time.Now()}
	}})
	// The first and whoever comes later are told that it is on its way
	for range 2 {
		var te *domain.TransportError
		if _, err := m.StickerSoon(context.Background(), "acc", "one"); !errors.As(err, &te) || !te.Retryable {
			t.Fatalf("%v", err)
		}
	}
	close(slow.sent)
	until(t, "it never came", func() bool {
		path, err := m.StickerSoon(context.Background(), "acc", "one")
		if err != nil {
			return false
		}
		st, err := os.Stat(path)
		return err == nil && st.Size() > 0
	})
}
