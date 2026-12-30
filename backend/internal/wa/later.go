package wa

import (
	"slices"
	"sync"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// mostLater is for how many messages changes are kept. Of old ones that never come, the oldest give way.
const mostLater = 500

// later keeps what was said about a message that isn't here yet: after a time without a connection the change can come
// first, and one that couldn't be read comes again long after it.
type later struct {
	mu  sync.Mutex
	ids []string
	all map[string][]func()
}

func (l *later) keep(id string, do func()) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.all == nil {
		l.all = map[string][]func(){}
	}
	if _, there := l.all[id]; !there {
		if len(l.ids) == mostLater {
			delete(l.all, l.ids[0])
			l.ids = l.ids[1:]
		}
		l.ids = append(l.ids, id)
	}
	l.all[id] = append(l.all[id], do)
}

func (l *later) take(id string) []func() {
	l.mu.Lock()
	defer l.mu.Unlock()
	do, there := l.all[id]
	if there {
		delete(l.all, id)
		l.ids = slices.DeleteFunc(l.ids, func(one string) bool { return one == id })
	}
	return do
}

// letChangesWait has edits, reactions and take-backs wait for their message.
func (m *Manager) letChangesWait(accountID string, c *ClientCallbacks) {
	came, edited, deleted, reacted := c.OnMessage, c.OnMessageEdited, c.OnMessageDeleted, c.OnReaction
	// A line in its place can be taken back, but not be changed
	wait := func(id string, lineWillDo bool, do func()) bool {
		acc, err := m.getAccount(accountID)
		if err != nil {
			return false
		}
		msg, err := acc.store.GetMessage(id)
		if err == nil && (lineWillDo || msg.Kind != domain.MessageKindSystem || msg.Body != waitingText || msg.Deleted) {
			return false
		}
		acc.later.keep(id, do)
		return true
	}
	c.OnMessage = func(msg domain.MessageRecord) {
		came(msg)
		if acc, err := m.getAccount(accountID); err == nil {
			for _, do := range acc.later.take(msg.ID) {
				do()
			}
		}
	}
	var edit func(chatID, msgID, text, at string, by []string)
	edit = func(chatID, msgID, text, at string, by []string) {
		if !wait(msgID, false, func() { edit(chatID, msgID, text, at, by) }) {
			edited(chatID, msgID, text, at, by)
		}
	}
	var gone func(chatID, msgID, scope string, by []string)
	gone = func(chatID, msgID, scope string, by []string) {
		if !wait(msgID, true, func() { gone(chatID, msgID, scope, by) }) {
			deleted(chatID, msgID, scope, by)
		}
	}
	var react func(chatID, msgID string, r domain.Reaction)
	react = func(chatID, msgID string, r domain.Reaction) {
		if !wait(msgID, false, func() { react(chatID, msgID, r) }) {
			reacted(chatID, msgID, r)
		}
	}
	c.OnMessageEdited, c.OnMessageDeleted, c.OnReaction = edit, gone, react
}
