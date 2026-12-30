package wa

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	wastore "go.mau.fi/whatsmeow/store"

	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

// A message counts as received once it is stored. One that couldn't be, on a full disk for example, isn't confirmed,
// and WhatsApp sends what isn't confirmed again with the next connection.

const (
	firstAgain = time.Minute
	lastAgain  = 15 * time.Minute
)

// heldBack knows whether something is still with WhatsApp, and when to ask for it.
type heldBack struct {
	mu     sync.Mutex
	missed bool
	due    time.Time
	pause  time.Duration
}

func (g *heldBack) miss(now time.Time) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.missed {
		return
	}
	g.missed = true
	// Longer each time, so that a disk that stays full doesn't mean one connection after the other
	g.pause = min(max(firstAgain, g.pause*2), lastAgain)
	g.due = now.Add(g.pause)
}

// stored is for a message that could be written: the next pause is a short one again.
func (g *heldBack) stored() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.missed {
		g.pause = 0
	}
}

// connected is for a new connection: what was missed comes with it.
func (g *heldBack) connected() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.missed = false
}

func (g *heldBack) isDue(now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.missed && !now.Before(g.due)
}

// AskAgain connects anew if messages couldn't be stored and there is room for them now.
func (a *WhatsmeowAdapter) AskAgain(ctx context.Context) {
	if !a.held.isDue(time.Now()) || !a.IsConnected() || !canWrite(a.dir) {
		return
	}
	a.held.connected()
	a.connected.Store(false)
	a.cli.Disconnect()
	if !a.isClosed() {
		_ = a.Connect(ctx)
	}
	if a.isClosed() { // meanwhile
		a.cli.Disconnect()
	}
}

// miss notes that something couldn't be stored, and says so.
func (a *WhatsmeowAdapter) miss() {
	a.held.miss(time.Now())
	a.sayHeld(true)
}

func (a *WhatsmeowAdapter) sayHeld(on bool) {
	if a.callbacks.OnHeldBack != nil {
		a.callbacks.OnHeldBack(on)
	}
}

func (a *WhatsmeowAdapter) isClosed() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.closed
}

// canWrite tries it: a full disk may still take a few bytes.
func canWrite(dir string) bool {
	path := filepath.Join(dir, "room.tmp")
	defer os.Remove(path)
	return os.WriteFile(path, make([]byte, 4<<20), 0o600) == nil
}

// noting is the library's own store for messages that are being taken in. When that can't be written, the message
// never gets as far as Lanner, and isn't confirmed either.
type noting struct {
	wastore.EventBuffer
	miss func()
}

func (n noting) DoDecryptionTxn(ctx context.Context, do func(context.Context) error) error {
	err := n.EventBuffer.DoDecryptionTxn(ctx, do)
	if store.MayPass(err) {
		n.miss()
		// The library takes every other error for a message that can't be read, and confirms it
		return fmt.Errorf("%w: %w", whatsmeow.ErrEventBufferDB, err)
	}
	return err
}

// noteMisses has to be called again after linking: the library puts its stores in place then.
func (a *WhatsmeowAdapter) noteMisses() {
	if _, there := a.cli.Store.EventBuffer.(noting); !there && a.cli.Store.EventBuffer != nil {
		a.cli.Store.EventBuffer = noting{a.cli.Store.EventBuffer, a.miss}
	}
}
