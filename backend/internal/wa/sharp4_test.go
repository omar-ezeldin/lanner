package wa

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func setPhone(acc *managedAccount, p Phone) {
	acc.mu.Lock()
	defer acc.mu.Unlock()
	acc.client = p.(AccountClient)
}

func loadNow(t *testing.T, m *Manager, id string) {
	t.Helper()
	if _, _, _, err := m.File(context.Background(), "acc", id); err != nil {
		t.Fatal(id, err)
	}
}

func widthOf(acc *managedAccount, id string) int {
	g, err := acc.store.GetMessage(id)
	if err != nil || g.Media == nil {
		return -1
	}
	return g.Media.Width
}

// Small loaded, all tries fail (offline), then the net is back and WhatsApp doesn't repeat what was confirmed.
func TestSharpLastSharpForgottenAfterTries(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(small())
	loadNow(t, m, "P")
	setPhone(acc, goneFile{p})
	if !p.handleEvent(sharpE()) {
		t.Fatal("not confirmed")
	}
	time.Sleep(200 * time.Millisecond)
	setPhone(acc, p)
	p.handleEvent(&events.Connected{})
	time.Sleep(200 * time.Millisecond)
	loadNow(t, m, "P")
	time.Sleep(200 * time.Millisecond)
	if w := widthOf(acc, "P"); w != 4160 {
		_, err := acc.store.GetMessage("H")
		t.Errorf("P is %d wide, H: %v. The sharp one was confirmed and nothing here knows of it any more", w, err)
	}
}

// The database is busy at the moment the sharp file is there.
func TestSharpLastSwapWhileLocked(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(small())
	loadNow(t, m, "P")
	slow := slowFile{p, make(chan struct{})}
	setPhone(acc, slow)
	p.handleEvent(sharpE())
	time.Sleep(50 * time.Millisecond)
	free := hold(t, pathOf(t, p.WhatsmeowAdapter, "messages.db"))
	close(slow.go_)
	time.Sleep(12 * time.Second)
	free()
	m.historyAgain(acc)
	time.Sleep(time.Second)
	if w := widthOf(acc, "P"); w != 4160 {
		t.Errorf("P stays %d", w)
	}
}

// Two accounts in the same group: the same ids.
func TestSharpLastTwoAccountsSameKey(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(small())
	loadNow(t, m, "P")
	_, over := m.once(context.Background(), "sharper other P") // the other account is loading its own
	p.handleEvent(sharpE())
	time.Sleep(50 * time.Millisecond)
	over()
	time.Sleep(300 * time.Millisecond)
	if w := widthOf(acc, "P"); w != 4160 {
		t.Errorf("P stays %d: whoever waits for the other account does nothing afterwards", w)
	}
}

// H stood alone and was loaded; its small one comes with a piece of history that has both.
func TestSharpLastHistoryBothWhileAloneLoaded(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(sharpE())
	loadNow(t, m, "H")
	setPhone(acc, goneFile{p})
	now := time.Now().Unix()
	p.handleEvent(histOf(annaJID, 0, web(annaJID, "H", false, annaJID, now, sharpPhoto("P", inHD)), web(annaJID, "P", false, annaJID, now, smallPhoto("sea"))))
	time.Sleep(200 * time.Millisecond)
	if _, _, _, err := m.File(context.Background(), "acc", "P"); err != nil {
		_, n, _ := acc.media.TotalSize()
		t.Errorf("the loaded sharp file is gone: %v; %d files here", err, n)
	}
}

// Read on the phone before the message is here; its piece of history has to wait for room.
func TestSharpLastReadLaterSurvivesWaiting(t *testing.T) {
	m, acc, a := linkedPhone(t)
	now := time.Now().Unix()
	m.readLater(acc, "O")
	free := hold(t, pathOf(t, a, "messages.db"))
	a.handleEvent(histOf(annaJID, 1, web(annaJID, "O", false, annaJID, now, says("old"))))
	free()
	m.historyAgain(acc)
	if g := shownIn(t, m, annaJID); len(g) != 1 {
		t.Fatalf("%d", len(g))
	}
	if u := unreadOf(t, acc, annaJID); u != 0 {
		t.Errorf("unread %d though it was read on the phone", u)
	}
}

func TestSharpLastNotice(t *testing.T) {
	m, acc, a := linkedPhone(t)
	free := hold(t, pathOf(t, a, "messages.db"))
	a.handleEvent(histOf(annaJID, 1, web(annaJID, "O", false, annaJID, time.Now().Unix(), says("old"))))
	a.handleEvent(written("N", time.Now())) // can't be stored either
	free()
	m.historyAgain(acc)
	if !a.held.isDue(time.Now().Add(time.Hour)) {
		t.Fatal("setup")
	}
	if !acc.snapshot().HeldBack {
		t.Error("the notice is gone while a new message still waits")
	}
}

func TestSharpLastOwnParent(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(event(annaJID, annaJID, false, "H", sharpPhoto("H", inHD)))
	if g := shownIn(t, m, annaJID); len(g) != 1 {
		t.Errorf("%d: it folded itself away", len(g))
	}
}

func TestSharpLastOtherKindInHistory(t *testing.T) {
	m, _, a := linkedPhone(t)
	now := time.Now().Unix()
	a.handleEvent(histOf(annaJID, 0, web(annaJID, "H", false, annaJID, now, sharpPhoto("P", waE2E.MessageAssociation_AVIF_IMAGE_DUAL_UPLOAD)), web(annaJID, "P", false, annaJID, now, says("words"))))
	if g := shownIn(t, m, annaJID); len(g) != 2 {
		t.Errorf("%d: a photo under a text is dropped", len(g))
	}
}

type otherFile struct {
	*pretendPhone
	go_ chan struct{}
}

func (s otherFile) Download(context.Context, domain.MessageRecord, []byte) ([]byte, error) {
	<-s.go_
	return []byte("quite another file, sharp"), nil
}

// Closing in the middle of the download.
func TestSharpLastCloseMeanwhile(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(small())
	loadNow(t, m, "P")
	slow := otherFile{p, make(chan struct{})}
	setPhone(acc, slow)
	p.handleEvent(sharpE())
	time.Sleep(50 * time.Millisecond)
	dir := acc.media.Dir()
	done := make(chan error)
	go func() { done <- m.Close() }()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("doesn't close")
	}
	close(slow.go_)
	time.Sleep(300 * time.Millisecond)
	c := 0
	_ = dir
	if _, n, err := acc.media.TotalSize(); err == nil {
		c = n
	}
	t.Logf("%d files after closing (1 is the small one); one more is an orphan nobody lists", c)
	if c != 1 {
		t.Error("orphan")
	}
}

// Fetched twice in a row: no loops, no doubles, only one download.
func TestSharpLastRepeats(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(small())
	loadNow(t, m, "P")
	for range 5 {
		p.handleEvent(sharpE())
		p.handleEvent(small())
	}
	until(t, "not sharp", func() bool { return widthOf(acc, "P") == 4160 })
	if u := unreadOf(t, acc, annaJID); u != 2 { // M1 of pretend and P
		t.Errorf("unread %d", u)
	}
	acc.mu.Lock()
	n := len(acc.pieces)
	acc.mu.Unlock()
	if n != 0 {
		t.Errorf("%d pieces", n)
	}
}
