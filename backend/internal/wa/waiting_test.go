package wa

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types/events"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestWhatCannotBeReadLeavesALine(t *testing.T) {
	defer func(d time.Duration) { waitingPause = d }(waitingPause)
	waitingPause = 30 * time.Millisecond
	_, acc, a := linkedPhone(t)
	lost := func(id string) *events.UndecryptableMessage {
		return &events.UndecryptableMessage{Info: event(annaJID, annaJID, false, id, says("")).Info}
	}
	unread := func() int { c, _ := acc.store.GetChat(annaJID.String()); return c.UnreadCount }

	a.handleEvent(lost("L1"))
	until(t, "no trace", func() bool { return acc.store.HasMessage("L1") })
	if got, _ := acc.store.GetMessage("L1"); got.Kind != domain.MessageKindSystem || got.Body != waitingText {
		t.Fatalf("%+v", got)
	}
	a.handleEvent(event(annaJID, annaJID, false, "L1", says("here it is")))
	if got, _ := acc.store.GetMessage("L1"); got.Kind != domain.MessageKindText || got.Body != "here it is" || unread() != 1 {
		t.Fatalf("%+v, unread %d", got, unread())
	}

	// The second try is quick: nobody sees a thing
	a.handleEvent(lost("L2"))
	a.handleEvent(event(annaJID, annaJID, false, "L2", says("quick")))
	hidden := lost("L3")
	hidden.DecryptFailMode = events.DecryptFailHide
	a.handleEvent(hidden)
	time.Sleep(80 * time.Millisecond)
	if got, _ := acc.store.GetMessage("L2"); got.Body != "quick" || unread() != 2 || acc.store.HasMessage("L3") {
		t.Fatalf("%+v, unread %d", got, unread())
	}

	once := lost("L4")
	once.UnavailableType = events.UnavailableTypeViewOnce
	a.handleEvent(once)
	if got, _ := acc.store.GetMessage("L4"); got.ViewOnce != "message" || got.Kind != domain.MessageKindText || got.Body != "View-once message. Open it on your phone." {
		t.Fatalf("%+v", got)
	}
}
