package wa

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// m5edit is a change on the phone that WhatsApp took at that time; the phone's own clock says something else
func m5edit(id, body string, at time.Time) *events.Message {
	e := event(annaJID, meJID, true, id, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(),
		Key: &waCommon.MessageKey{ID: proto.String("MINE")}, EditedMessage: says(body), TimestampMS: proto.Int64(time.Now().UnixMilli())}})
	e.Info.Timestamp = at
	return e
}

// five unread, only the newest is here; it is deleted for me
func TestM1MoreUnreadThanHere(t *testing.T) {
	_, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 100
	a.handleEvent(hist(annaJID, 5, web(annaJID, "H1", false, annaJID, n, says("1"))))
	t.Log("before", unreadOf(t, acc, annaJID))
	a.handleEvent(&events.DeleteForMe{ChatJID: annaJID, MessageID: "H1", Timestamp: time.Now()})
	if u := unreadOf(t, acc, annaJID); u != 4 {
		t.Fatalf("unread %d, want 4", u)
	}
}

// two unread, an older one came with a later part; the newest is deleted for me
func TestM2Second(t *testing.T) {
	_, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 1000
	a.handleEvent(hist(annaJID, 2, web(annaJID, "H3", false, annaJID, n+3, says("3")), web(annaJID, "H2", false, annaJID, n+2, says("2")), web(annaJID, "H1", false, annaJID, n+1, says("1"))))
	a.handleEvent(hist(annaJID, 2, web(annaJID, "H0", false, annaJID, n, says("0"))))
	for _, id := range []string{"H0", "H1", "H2", "H3"} {
		g, _ := acc.store.GetMessage(id)
		t.Log(id, g.Status)
	}
	a.handleEvent(&events.DeleteForMe{ChatJID: annaJID, MessageID: "H3", Timestamp: time.Now()})
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Fatalf("unread %d, want 1", u)
	}
}

// a line gives way to an unread message: number and message agree, and reading works
func TestM3Line(t *testing.T) {
	for _, readHere := range []bool{false, true} {
		quick(t)
		m, acc, a := linkedPhone(t)
		a.handleEvent(written("A", time.Now().Add(-time.Minute)))
		a.handleEvent(lostOne("L"))
		until(t, "no line", func() bool { return acc.store.HasMessage("L") })
		time.Sleep(20 * time.Millisecond)
		before, want := unreadOf(t, acc, annaJID), 2
		if readHere {
			_ = m.MarkRead("acc", annaJID.String(), "")
			want = 0
		}
		a.handleEvent(hist(annaJID, 2, web(annaJID, "L", false, annaJID, time.Now().Unix(), says("here"))))
		g, _ := acc.store.GetMessage("L")
		if u := unreadOf(t, acc, annaJID); u != want || (g.Status == domain.MessageStatusRead) != readHere {
			t.Errorf("read here %v: before %d, now %d want %d, message %s", readHere, before, u, want, g.Status)
		}
	}
}

// the newer change came first, a restart, then the older one
func TestM4EditRestart(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(event(annaJID, meJID, true, "MINE", says("one")))
	a.handleEvent(m5edit("e2", "newer", time.Now().Add(-10*time.Second)))
	a.handleEvent(m5edit("e1", "older", time.Now().Add(-60*time.Second)))
	if g := messages(t, m, annaJID); g[0].Body != "newer" {
		t.Fatalf("%q", g[0].Body)
	}
}

// changed on the phone, then here, and the phone's change comes late
func TestM5EditHereLast(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(event(annaJID, meJID, true, "MINE", says("one")))
	_, _ = acc.store.EditMessageAt(annaJID.String(), "MINE", "here, last", domain.FormatTimestamp(time.Now()))
	a.handleEvent(m5edit("e1", "phone, a minute before", time.Now().Add(-60*time.Second)))
	if g := messages(t, m, annaJID); g[0].Body != "here, last" {
		t.Fatalf("%q", g[0].Body)
	}
}

// reaction, change under the old address after a move
func TestM6OldAddress(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "B0", says("x")))
	e := event(bobL, bobL, false, "B1", says("y"))
	e.Info.SenderAlt = bobN
	a.handleEvent(e)
	a.handleEvent(event(bobL, bobL, false, "r", &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("B0")}, Text: proto.String("👍")}}))
	n := 0
	for _, g := range messages(t, m, bobN) {
		n += len(g.Reactions)
	}
	if n != 1 {
		t.Fatalf("%d reactions", n)
	}
}

// as TestM6OldAddress, but the number is known the way whatsmeow keeps it
func TestN1KnownNumber(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "B0", says("x")))
	e := event(bobL, bobL, false, "B1", says("y"))
	e.Info.SenderAlt = bobN
	a.handleEvent(e)
	if err := a.cli.Store.LIDs.PutLIDMapping(context.Background(), bobL, bobN); err != nil {
		t.Fatal(err)
	}
	a.handleEvent(event(bobL, bobL, false, "r", &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("B0")}, Text: proto.String("👍")}}))
	n := 0
	for _, g := range messages(t, m, bobN) {
		n += len(g.Reactions)
	}
	if n != 1 {
		t.Fatalf("%d reactions", n)
	}
}

// five unread, a line among them, only it is here; its message comes
func TestN2LineTakesTheRest(t *testing.T) {
	quick(t)
	_, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 100
	a.handleEvent(hist(annaJID, 5, web(annaJID, "H1", false, annaJID, n, says("1"))))
	a.handleEvent(lostOne("L"))
	until(t, "no line", func() bool { return acc.store.HasMessage("L") })
	time.Sleep(20 * time.Millisecond)
	before := unreadOf(t, acc, annaJID)
	a.handleEvent(hist(annaJID, 6, web(annaJID, "L", false, annaJID, time.Now().Unix(), says("here"))))
	g, _ := acc.store.GetMessage("L")
	if u := unreadOf(t, acc, annaJID); u != before || g.Status == domain.MessageStatusRead {
		t.Fatalf("unread %d, was %d, message %s", u, before, g.Status)
	}
}
