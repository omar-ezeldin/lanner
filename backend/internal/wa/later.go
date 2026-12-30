package wa

import (
	"slices"
	"sync"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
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

func isLine(msg domain.MessageRecord) bool {
	return msg.Kind == domain.MessageKindSystem && msg.Body == waitingText && !msg.Deleted
}

// now is the address a chat has by now.
func (a *managedAccount) now(chatID string) string {
	for range 3 {
		to, ok := a.moves.Load(chatID)
		if !ok {
			break
		}
		chatID = to.(string)
	}
	return chatID
}

// isAfter reports whether a is after b. False when one of them isn't known.
func isAfter(a, b string) bool {
	x, err1 := time.Parse(time.RFC3339, a)
	y, err2 := time.Parse(time.RFC3339, b)
	return err1 == nil && err2 == nil && x.After(y)
}

// wasReadTo keeps how far a chat was read on the phone, for what comes later and is older than that. Never further than
// now: the phone's clock may be ahead. Of the same second as the last one read, another message may be new.
func (a *managedAccount) wasReadTo(chatID, until string, before bool) {
	at, err := time.Parse(time.RFC3339, until)
	if err != nil {
		return
	}
	if before {
		at = at.Add(-time.Millisecond)
	}
	if now := time.Now().Truncate(time.Second); !at.Before(now) {
		at = now.Add(-time.Millisecond)
	}
	until = domain.FormatTimestamp(at)
	if to, _ := a.readTo.Load(chatID); to == nil || to.(string) < until {
		a.readTo.Store(chatID, until)
	}
}

// readLater is for a message that was read on the phone and isn't here yet, or can't be read here yet.
func (m *Manager) readLater(acc *managedAccount, id string) {
	acc.small.keep(id, func() {
		msg, err := acc.store.GetMessage(id)
		if err != nil {
			return
		}
		_ = acc.store.MarkReadUntil(msg.ChatID, msg.CreatedAt)
		m.emitChat(acc, msg.ChatID)
		m.emitAccount(acc)
		if isLine(msg) {
			m.readLater(acc, id)
		}
	})
}

// letChangesWait has edits, reactions, pins, ticks and take-backs wait for their message.
func (m *Manager) letChangesWait(accountID string, c *ClientCallbacks) {
	came, history := c.OnMessage, c.OnHistory
	edited, deleted, reacted, pinned, got := c.OnMessageEdited, c.OnMessageDeleted, c.OnReaction, c.OnPin, c.OnPersonReceipt
	// A line in its place can be taken back, but not be changed
	wait := func(small bool, id string, lineWillDo bool, do func(acc *managedAccount)) bool {
		acc, err := m.getAccount(accountID)
		if err != nil {
			return false
		}
		missing := func() bool {
			msg, err := acc.store.GetMessage(id)
			return err != nil || !lineWillDo && isLine(msg)
		}
		if !missing() {
			return false
		}
		in := &acc.later
		if small {
			in = &acc.small
		}
		in.keep(id, func() { do(acc) })
		// It may have come between the look and the note
		if !missing() {
			for _, do := range in.take(id) {
				do()
			}
		}
		return true
	}
	follow := func(acc *managedAccount, id string) {
		for _, do := range append(acc.later.take(id), acc.small.take(id)...) {
			do()
		}
	}
	// What stood here under the copy's own id goes, and what was said about it moves over
	fold := func(acc *managedAccount, copied domain.MessageRecord) {
		was, err := acc.store.GetMessage(copied.ID)
		if err != nil || was.Deleted {
			return
		}
		// Of two that were shown, the small one was deleted here and the sharp one kept
		if of, err := acc.store.GetMessage(copied.CopyOf); err == nil && of.Deleted && of.DeletedScope == "me" && !isLine(was) {
			return
		}
		loading := false
		waiting, _ := acc.store.Copies(copied.CopyOf)
		for _, one := range waiting {
			loading = loading || one.ID == copied.ID
		}
		for _, r := range was.Reactions {
			reacted(was.ChatID, copied.CopyOf, r)
		}
		if was.IsStarred {
			_, _ = acc.store.StarMessage(was.ChatID, copied.CopyOf, true)
		}
		deleted(was.ChatID, copied.ID, "me", nil)
		if loading {
			_ = acc.store.PutCopy(copied) // whoever deletes a message has its copy gone too, but this one is on its way
		}
	}
	// A copy that came before its message stands alone until that is here
	var alone func(copied domain.MessageRecord)
	alone = func(copied domain.MessageRecord) {
		try := func(acc *managedAccount) {
			copied.ChatID, copied.SenderID = acc.now(copied.ChatID), acc.now(copied.SenderID)
			done, err := m.takeCopy(acc, copied)
			if done {
				fold(acc, copied)
			} else if err != nil {
				acc.waitForRoom(func() { alone(copied) })
			} else if of, err := acc.store.GetMessage(copied.CopyOf); err == nil && isLine(of) {
				alone(copied)
			} else if err == nil {
				_ = acc.store.DropCopy(copied.ID) // it can't ever be part of that
			}
		}
		if !wait(false, copied.CopyOf, false, try) {
			if acc, err := m.getAccount(accountID); err == nil {
				try(acc)
			}
		}
	}
	c.OnMessage = func(msg domain.MessageRecord) error {
		if msg.CopyOf != "" {
			if acc, err := m.getAccount(accountID); err == nil {
				msg.AccountID = accountID
				done, err := m.takeCopy(acc, msg)
				if done {
					fold(acc, msg)
				}
				if done || err != nil {
					return err
				}
				if err := acc.store.PutCopy(msg); store.MayPass(err) {
					return err
				}
				defer alone(msg)
			}
		}
		if err := came(msg); err != nil {
			return err
		}
		acc, err := m.getAccount(accountID)
		if err != nil {
			return nil
		}
		// Read on the phone before it came here
		if to, ok := acc.readTo.Load(msg.ChatID); ok && !msg.FromMe && msg.CreatedAt <= to.(string) {
			_ = acc.store.MarkReadUntil(msg.ChatID, to.(string))
			m.emitChat(acc, msg.ChatID)
			m.emitAccount(acc)
		}
		follow(acc, msg.ID)
		// One that came before Lanner was started this time
		copies, _ := acc.store.Copies(msg.ID)
		for _, one := range copies {
			alone(one)
		}
		return nil
	}
	c.OnHistory = func(h store.History, progress int) error {
		acc, err := m.getAccount(accountID)
		if err != nil {
			return err
		}
		whole := h
		left, copies, gone, err := m.takeCopies(acc, h.Messages)
		if err == nil {
			h.Messages = left
			for _, one := range copies {
				if err = acc.store.PutCopy(one); err != nil {
					break
				}
			}
		}
		if err == nil {
			err = history(h, progress)
		}
		if store.MayPass(err) {
			// The library has it deleted at WhatsApp in any case, so it waits here for room
			acc.waitForRoom(func() { _ = c.OnHistory(whole, progress) })
			c.OnHeldBack(true)
		}
		if err != nil {
			return err
		}
		for _, one := range gone {
			fold(acc, one) // from before Lanner knew that it is a copy
		}
		came := map[string]bool{}
		for _, msg := range h.Messages {
			came[msg.ID] = true
			follow(acc, msg.ID)
		}
		waiting, _ := acc.store.Copies("")
		for _, one := range waiting {
			if came[one.CopyOf] || came[one.ID] {
				alone(one)
			}
		}
		return nil
	}
	// What waits for its file, or came while Lanner was closed
	connection := c.OnConnection
	c.OnConnection = func(state domain.ConnectionState, reason string) {
		connection(state, reason)
		if state != domain.ConnectionStateConnected {
			return
		}
		go func() {
			acc, err := m.getAccount(accountID)
			if err != nil {
				return
			}
			waiting, _ := acc.store.Copies("")
			for _, one := range waiting {
				if of, err := acc.store.GetMessage(one.CopyOf); err == nil && !isLine(of) {
					alone(one)
				} else if isAfter(domain.FormatTimestamp(time.Now().Add(-30*24*time.Hour)), one.CreatedAt) {
					_ = acc.store.DropCopy(one.ID) // stands alone for good
				}
			}
		}()
	}
	// Whoever wrote it may have another address by then too
	same := func(acc *managedAccount, by []string) []string {
		all := slices.Clone(by)
		for _, one := range by {
			all = append(all, acc.now(one))
		}
		return all
	}
	var edit func(chatID, msgID, text, at string, who []domain.Mention, by []string)
	edit = func(chatID, msgID, text, at string, who []domain.Mention, by []string) {
		if !wait(false, msgID, false, func(acc *managedAccount) { edit(acc.now(chatID), msgID, text, at, who, same(acc, by)) }) {
			edited(chatID, msgID, text, at, who, by)
		}
	}
	var gone func(chatID, msgID, scope string, by []string)
	gone = func(chatID, msgID, scope string, by []string) {
		if !wait(scope == "me", msgID, true, func(acc *managedAccount) { gone(acc.now(chatID), msgID, scope, same(acc, by)) }) {
			deleted(chatID, msgID, scope, by)
		}
	}
	var react func(chatID, msgID string, r domain.Reaction)
	react = func(chatID, msgID string, r domain.Reaction) {
		if wait(false, msgID, false, func(acc *managedAccount) {
			r.SenderID = acc.now(r.SenderID)
			react(acc.now(chatID), msgID, r)
		}) {
			return
		}
		if acc, err := m.getAccount(accountID); err == nil {
			// Nobody reacts from one chat to a message in another
			if msg, err := acc.store.GetMessage(msgID); err == nil && (msg.Deleted || msg.ChatID != acc.now(chatID)) {
				return
			}
		}
		reacted(chatID, msgID, r)
	}
	var pin func(chatID, msgID string, on bool, until string)
	pin = func(chatID, msgID string, on bool, until string) {
		if !wait(false, msgID, false, func(acc *managedAccount) { pin(acc.now(chatID), msgID, on, until) }) {
			pinned(chatID, msgID, on, until)
		}
	}
	var tick func(chatID string, r store.Receipt)
	tick = func(chatID string, r store.Receipt) {
		if !wait(true, r.MessageID, true, func(acc *managedAccount) {
			r.PersonID = acc.now(r.PersonID)
			tick(acc.now(chatID), r)
		}) {
			got(chatID, r)
		}
	}
	c.OnMessageEdited, c.OnMessageDeleted, c.OnReaction, c.OnPin, c.OnPersonReceipt = edit, gone, react, pin, tick
}
