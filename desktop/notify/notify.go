// Package notify decides how messages become notifications: the first of a chat at once, more of
// the same chat in the next seconds as one count.
package notify

import (
	"fmt"
	"sync"
	"time"
)

// Note is one notification.
type Note struct {
	Account, Chat, Title, Text string
}

// Group puts the messages of one chat together.
type Group struct {
	// Every is how long a chat waits after a notification for the next one.
	Every time.Duration
	// Send shows one. Quiet says that nothing should be shown now.
	Send  func(Note)
	Quiet func() bool

	mu   sync.Mutex
	wait map[string]*burst
}

type burst struct {
	last  Note
	count int
}

// Add takes a new message.
func (g *Group) Add(n Note) {
	if g.Quiet() {
		return
	}
	key := n.Account + "\n" + n.Chat
	g.mu.Lock()
	if b := g.wait[key]; b != nil {
		b.last = n
		b.count++
		g.mu.Unlock()
		return
	}
	if g.wait == nil {
		g.wait = map[string]*burst{}
	}
	g.wait[key] = &burst{}
	g.mu.Unlock()
	time.AfterFunc(g.Every, func() { g.next(key) })
	g.Send(n)
}

func (g *Group) next(key string) {
	g.mu.Lock()
	b := g.wait[key]
	if b.count == 0 {
		delete(g.wait, key)
		g.mu.Unlock()
		return
	}
	n, count := b.last, b.count
	b.count = 0
	g.mu.Unlock()
	time.AfterFunc(g.Every, func() { g.next(key) })
	// Read meanwhile
	if g.Quiet() {
		return
	}
	if count > 1 {
		n.Text = fmt.Sprintf("%d new messages\n%s", count, n.Text)
	}
	g.Send(n)
}
