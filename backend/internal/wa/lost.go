package wa

import (
	"context"
	"encoding/base64"
	"errors"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// WhatsApp deletes files after a while. The phone still has its favorite stickers, and sends one up again when it is
// asked for it by the sum of its picture.

const (
	lostTogether = 400 * time.Millisecond // what is missed within this time goes into one request
	lostWait     = 40 * time.Second
	lostPause    = 10 * time.Minute // until the same one is asked for again
)

type lostSticker struct {
	asked time.Time
	done  chan struct{}
	again *waE2E.StickerMessage // nil when the phone has none either
}

type lostStickers struct {
	mu   sync.Mutex
	all  map[string]*lostSticker // by the sum of the picture, as it is asked for
	next []string
}

func noLonger(err error) bool {
	return errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith403) || errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith404) || errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith410)
}

// want notes that a sticker is missed. First is true for the one that sends the request for all.
func (l *lostStickers) want(sum []byte, now time.Time) (s *lostSticker, first bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	key := base64.StdEncoding.EncodeToString(sum)
	if s = l.all[key]; s != nil && now.Sub(s.asked) < lostPause {
		return s, false
	}
	if l.all == nil {
		l.all = map[string]*lostSticker{}
	}
	s = &lostSticker{asked: now, done: make(chan struct{})}
	l.all[key] = s
	l.next = append(l.next, key)
	return s, len(l.next) == 1
}

func (l *lostStickers) take() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	keys := l.next
	l.next = nil
	return keys
}

// answer takes what the phone sent. Only what was asked for counts.
func (l *lostStickers) answer(results []*waE2E.PeerDataOperationRequestResponseMessage_PeerDataOperationResult) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, r := range results {
		again := r.GetStickerMessage()
		s := l.all[base64.StdEncoding.EncodeToString(again.GetFileSHA256())]
		if s == nil || s.again != nil || again.GetDirectPath() == "" {
			continue
		}
		s.again = again
		close(s.done)
	}
}

func askForStickers(sums []string) *waE2E.Message {
	ask := &waE2E.PeerDataOperationRequestMessage{PeerDataOperationRequestType: waE2E.PeerDataOperationRequestType_UPLOAD_STICKER.Enum()}
	for _, sum := range sums {
		ask.RequestStickerReupload = append(ask.RequestStickerReupload, &waE2E.PeerDataOperationRequestMessage_RequestStickerReupload{FileSHA256: proto.String(sum)})
	}
	return &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type:                            waE2E.ProtocolMessage_PEER_DATA_OPERATION_REQUEST_MESSAGE.Enum(),
		PeerDataOperationRequestMessage: ask,
	}}
}

// stickersAgain is true for the phone's answer. Nobody else can give one: it must come from the account's own first device.
func (a *WhatsmeowAdapter) stickersAgain(evt *events.Message) bool {
	answer := evt.Message.GetProtocolMessage().GetPeerDataOperationRequestResponseMessage()
	if answer == nil || answer.GetPeerDataOperationRequestType() != waE2E.PeerDataOperationRequestType_UPLOAD_STICKER {
		return false
	}
	if evt.Info.IsFromMe && evt.Info.Sender.Device == 0 {
		a.lost.answer(answer.GetPeerDataOperationResult())
	}
	return true
}

// StickerAgain has the phone send a sticker up again that WhatsApp doesn't have any more. It gives the message to load it with.
func (a *WhatsmeowAdapter) StickerAgain(ctx context.Context, raw, sum []byte) ([]byte, error) {
	none := domain.NewTransportError(domain.ErrCodeNotFound, "the sticker is no longer on WhatsApp", false)
	if len(sum) == 0 || a.options.SelfOnly {
		return nil, none
	}
	if !a.IsConnected() {
		return nil, errOffline
	}
	s, first := a.lost.want(sum, time.Now())
	if first {
		time.AfterFunc(lostTogether, func() {
			ctx, stop := context.WithTimeout(context.Background(), lostWait)
			defer stop()
			_, _ = a.cli.SendPeerMessage(ctx, askForStickers(a.lost.take()))
		})
	}
	// Those who come later wait only for what is left of the time
	wait := time.NewTimer(time.Until(s.asked.Add(lostWait)))
	defer wait.Stop()
	select {
	case <-s.done:
	case <-wait.C:
		return nil, none
	case <-ctx.Done():
		return nil, none
	}
	return refreshed(raw, s.again)
}

// refreshed keeps the sound of before when the phone sent only the picture.
func refreshed(raw []byte, again *waE2E.StickerMessage) ([]byte, error) {
	var before waE2E.Message
	_ = proto.Unmarshal(raw, &before)
	again = proto.Clone(again).(*waE2E.StickerMessage)
	if again.GetAudio() == nil {
		again.Audio = before.GetStickerMessage().GetAudio()
	}
	return proto.Marshal(&waE2E.Message{StickerMessage: again})
}
