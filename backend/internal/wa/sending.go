package wa

import (
	"context"
	"errors"
	"maps"
	"slices"
	"sync"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// sending is a message on its way out. Until it leaves it can be stopped, and nobody ever sees it.
// Once it has left, only WhatsApp can take it back.
type sending struct {
	mu     sync.Mutex
	left   bool
	gone   bool
	cancel context.CancelFunc
	done   chan struct{}
	file   bool
	chat   string   // with its account
	before *sending // the one sent before it in the same chat
}

// How long a message waits for the one sent before it. Files are prepared at the same time and keep
// their order; a few words don't wait for a film.
var (
	fileWait = time.Minute
	textWait = 8 * time.Second
)

// turns knows the last message on its way in each chat.
type turns struct {
	mu   sync.Mutex
	last map[string]*sending
}

// wait lets the one before go first: everything is prepared at once, but leaves in order.
func (s *sending) wait(ctx context.Context) {
	if s.before == nil {
		return
	}
	limit := textWait
	if s.file && s.before.file {
		limit = fileWait
	}
	late := time.NewTimer(limit)
	defer late.Stop()
	select {
	case <-s.before.done:
	case <-late.C:
	case <-ctx.Done():
	}
	s.before = nil
}

func (s *sending) leave() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.left = !s.gone
	return s.left
}

func (s *sending) stop() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.left {
		return false
	}
	s.gone = true
	s.cancel()
	return true
}

func (s *sending) stopped() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.gone
}

func (m *Manager) startSending(accountID, chatID, id string, file bool, cancel context.CancelFunc) (*sending, func()) {
	key, chat := accountID+" "+id, accountID+" "+chatID
	job := &sending{cancel: cancel, done: make(chan struct{}), file: file, chat: chat}
	m.jobs.Store(key, job)
	m.turns.mu.Lock()
	if m.turns.last == nil {
		m.turns.last = map[string]*sending{}
	}
	job.before = m.turns.last[chat]
	m.turns.last[chat] = job
	m.turns.mu.Unlock()
	return job, func() {
		m.jobs.CompareAndDelete(key, job)
		m.turns.mu.Lock()
		if m.turns.last[chat] == job {
			delete(m.turns.last, chat)
		}
		m.turns.mu.Unlock()
		cancel()
		close(job.done)
	}
}

// stopChat stops what hasn't left yet in a chat that is being cleared or deleted.
func (m *Manager) stopChat(accountID, chatID string) {
	m.jobs.Range(func(_, v any) bool {
		if job := v.(*sending); job.chat == accountID+" "+chatID {
			job.stop()
		}
		return true
	})
}

// stopSending says whether the message was stopped before it left. One that is just leaving is
// waited for: WhatsApp can only take back what it has.
func (m *Manager) stopSending(ctx context.Context, accountID, id string) bool {
	v, ok := m.jobs.Load(accountID + " " + id)
	if !ok {
		return false
	}
	job := v.(*sending)
	if job.stop() {
		return true
	}
	select {
	case <-job.done:
	case <-ctx.Done():
	}
	return false
}

// mayChange says whether a change to a message is by somebody who can make it: its author, or
// for taking it back also an admin of the group. The addresses are compared in every form, since
// a message can be stored under a number and changed under the hidden id.
func (a *managedAccount) mayChange(chatID, msgID string, by []string, orAdmin bool) bool {
	msg, err := a.store.GetMessage(msgID)
	if err != nil || msg.ChatID != chatID {
		return false
	}
	if msg.SenderID != "" && slices.Contains(by, msg.SenderID) || msg.SenderJID != "" && slices.Contains(by, msg.SenderJID) {
		return true
	}
	if !orAdmin {
		return false
	}
	chat, err := a.store.GetChat(chatID)
	return err == nil && chat.IsGroup && slices.ContainsFunc(chat.Participants, func(p domain.ChatParticipant) bool {
		return p.Role == "admin" && slices.Contains(by, p.ID)
	})
}

// tellReads tells the senders what was read, also what was read without a connection.
func (m *Manager) tellReads(acc *managedAccount) {
	if !acc.begin() {
		return
	}
	defer acc.work.Done()
	acc.readsMu.Lock()
	defer acc.readsMu.Unlock()
	phone := acc.phone()
	if phone == nil || !phone.IsConnected() {
		return
	}
	reads, err := acc.store.UnsentReads()
	if err != nil {
		return
	}
	for chat, some := range reads {
		ctx, stop := context.WithTimeout(context.Background(), 30*time.Second)
		err := phone.MarkRead(ctx, chat, some)
		stop()
		if err == nil || errors.Is(err, errSelfOnly) {
			_ = acc.store.DropReads(some)
		}
	}
}

// waitForRoom keeps what couldn't be stored for the next try.
func (a *managedAccount) waitForRoom(again func()) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.pieces = append(a.pieces, again)
}

// historyAgain stores the old chats there was no room for. What still doesn't fit waits on.
func (m *Manager) historyAgain(acc *managedAccount) {
	acc.mu.Lock()
	all := acc.pieces
	acc.pieces = nil
	acc.mu.Unlock()
	if len(all) == 0 {
		return
	}
	for i, again := range all {
		again()
		acc.mu.Lock()
		still := len(acc.pieces) > 0
		if still {
			acc.pieces = append(acc.pieces, all[i+1:]...) // no use trying the others now
		}
		acc.mu.Unlock()
		if still {
			return
		}
	}
	// New messages may be waiting too
	if a, ok := acc.phone().(interface{ isHeld() bool }); ok && a.isHeld() {
		return
	}
	acc.mu.Lock()
	acc.summary.HeldBack = false
	acc.mu.Unlock()
	m.emitAccount(acc)
}

// endPins takes down what was pinned for a day, a week or a month: WhatsApp says nothing when that is over.
func (m *Manager) endPins(acc *managedAccount) {
	over, _ := acc.store.EndPins()
	for _, msg := range acc.withQuotes(over) {
		m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: msg.AccountID, ChatID: msg.ChatID, Message: &msg})
	}
}

// endMutes says when a mute is over: nothing else happens then that would show it.
func (m *Manager) endMutes() {
	look := time.NewTicker(20 * time.Second)
	defer look.Stop()
	for {
		select {
		case <-m.over:
			return
		case <-look.C:
		}
		m.mu.RLock()
		accs := slices.Collect(maps.Values(m.accounts))
		m.mu.RUnlock()
		for _, acc := range accs {
			if !acc.begin() {
				continue
			}
			over, _ := acc.store.EndMutes()
			m.endPins(acc)
			m.historyAgain(acc)
			acc.work.Done()
			m.dropFiles(acc)
			if again, ok := acc.getClient().(interface{ AskAgain(context.Context) }); ok {
				again.AskAgain(context.Background())
			}
			for _, id := range over {
				m.emitChat(acc, id)
			}
		}
	}
}
