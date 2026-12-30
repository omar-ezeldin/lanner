package wa

import (
	"context"
	"sync"
	"time"

	"go.mau.fi/whatsmeow/types/events"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

const (
	waitingText = "This message can’t be read here yet. Lanner has asked for it again. You can read it on your phone."
)

// Most of what can't be read comes again by itself within a moment: nobody has to see that.
var waitingPause = 5 * time.Second

// waiting is what came and couldn't be read: true once the chat says so.
type waiting struct {
	mu  sync.Mutex
	all map[string]bool
}

// came is for a message that can be read. It says whether something stands in its place.
func (w *waiting) came(id string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	shown := w.all[id]
	delete(w.all, id)
	return shown
}

// notYet leaves a line in the chat for a message that can't be read, so that nobody misses it without knowing.
func (a *WhatsmeowAdapter) notYet(ctx context.Context, evt *events.UndecryptableMessage) {
	if evt.DecryptFailMode == events.DecryptFailHide || ignored(evt.Info.Chat) || evt.Info.ID == "" || a.callbacks.OnMessage == nil {
		return
	}
	a.sameChat(ctx, evt.Info.Chat, a.chatOf(ctx, evt.Info.MessageSource), evt.Info.PushName)
	rec := a.head(ctx, &events.Message{Info: evt.Info})
	rec.Kind, rec.Body = domain.MessageKindSystem, waitingText
	if evt.UnavailableType == events.UnavailableTypeViewOnce {
		markOnce(&rec, "message") // never comes to a computer
		_ = a.callbacks.OnMessage(rec)
		return
	}
	a.waiting.mu.Lock()
	defer a.waiting.mu.Unlock()
	if _, known := a.waiting.all[rec.ID]; known {
		return
	}
	if a.waiting.all == nil {
		a.waiting.all = map[string]bool{}
	}
	a.waiting.all[rec.ID] = false
	time.AfterFunc(waitingPause, func() {
		a.waiting.mu.Lock()
		defer a.waiting.mu.Unlock()
		if _, still := a.waiting.all[rec.ID]; still {
			a.waiting.all[rec.ID] = true
			_ = a.callbacks.OnMessage(rec)
		}
	})
}
