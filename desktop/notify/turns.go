package notify

import (
	"sync"
	"time"
)

// oneTurn is how long a chat must be silent before its next message is heard again.
const oneTurn = 5 * time.Minute

// Turns says which messages are heard: several in a row from one chat only once.
type Turns struct {
	mu   sync.Mutex
	last map[string]time.Time
}

// Begins says whether this message is the first in a row from its chat.
func (t *Turns) Begins(account, chat string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.last == nil {
		t.last = map[string]time.Time{}
	}
	before, was := t.last[account+" "+chat]
	t.last[account+" "+chat] = now
	return !was || now.Sub(before) > oneTurn
}

// End comes when the person opened, answered or closed it.
func (t *Turns) End(account, chat string) {
	t.mu.Lock()
	delete(t.last, account+" "+chat)
	t.mu.Unlock()
}

// EndAll comes when the person is back in Lanner.
func (t *Turns) EndAll() {
	t.mu.Lock()
	t.last = nil
	t.mu.Unlock()
}
