package wa

import (
	"context"
	"slices"
	"sync"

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

func (m *Manager) startSending(accountID, id string, cancel context.CancelFunc) (*sending, func()) {
	key, job := accountID+" "+id, &sending{cancel: cancel, done: make(chan struct{})}
	m.jobs.Store(key, job)
	return job, func() {
		m.jobs.CompareAndDelete(key, job)
		cancel()
		close(job.done)
	}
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
