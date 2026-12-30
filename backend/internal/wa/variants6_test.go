package wa

import (
	"fmt"
	"slices"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func q6web(n int64, i int) *waHistorySync.HistorySyncMsg {
	return web(annaJID, fmt.Sprint("H", i), false, annaJID, n+int64(i), says("x"))
}
func q6open(t *testing.T, acc *managedAccount) (out []string) {
	l, err := acc.store.UnreadIncoming(annaJID.String())
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range l {
		out = append(out, u.ID)
	}
	slices.Sort(out)
	return
}
func q6is(t *testing.T, acc *managedAccount, number int, want ...string) {
	t.Helper()
	if g, u := q6open(t, acc), unreadOf(t, acc, annaJID); u != number || !slices.Equal(g, want) {
		t.Errorf("number %d, unread %v; want %d, %v", u, g, number, want)
	}
}

// a live message comes before the first piece: three older ones are unread too
func TestQ1LiveFirst(t *testing.T) {
	_, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 1000
	a.handleEvent(written("L", time.Now()))
	a.handleEvent(hist(annaJID, 3, q6web(n, 3), q6web(n, 2), q6web(n, 1), q6web(n, 0)))
	// the number is another matter: what was unread must still be, or its senders never hear that it was read
	if g := q6open(t, acc); !slices.Equal(g, []string{"H1", "H2", "H3", "L"}) {
		t.Fatalf("unread %v, number %d", g, unreadOf(t, acc, annaJID))
	}
}

// the older piece comes first
func TestQ2OlderPieceFirst(t *testing.T) {
	_, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 1000
	a.handleEvent(hist(annaJID, 2, q6web(n, 1), q6web(n, 0)))
	a.handleEvent(hist(annaJID, 2, q6web(n, 3), q6web(n, 2)))
	for _, id := range []string{"H2", "H3"} {
		if !slices.Contains(q6open(t, acc), id) {
			t.Fatalf("%s is new and counts as read; unread %v, number %d", id, q6open(t, acc), unreadOf(t, acc, annaJID))
		}
	}
}

// read between two pieces, and a live one between them
func TestQ3Between(t *testing.T) {
	m, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 1000
	a.handleEvent(hist(annaJID, 4, q6web(n, 5), q6web(n, 4)))
	a.handleEvent(written("L", time.Now()))
	a.handleEvent(hist(annaJID, 4, q6web(n, 3), q6web(n, 2), q6web(n, 1)))
	q6is(t, acc, 5, "H2", "H3", "H4", "H5", "L")
	_ = m.MarkRead("acc", annaJID.String(), "")
	a.handleEvent(hist(annaJID, 4, q6web(n, 0)))
	q6is(t, acc, 0)
	a.handleEvent(written("L2", time.Now()))
	q6is(t, acc, 1, "L2")
}

// read after the first piece, with some of the unread ones not here yet
func TestQ4ReadEarly(t *testing.T) {
	m, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 1000
	a.handleEvent(hist(annaJID, 4, q6web(n, 5), q6web(n, 4)))
	_ = m.MarkRead("acc", annaJID.String(), "")
	a.handleEvent(hist(annaJID, 4, q6web(n, 3), q6web(n, 2), q6web(n, 1)))
	q6is(t, acc, 0)
}

// marked unread by hand
func TestQ5Marked(t *testing.T) {
	_, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 1000
	h := hist(annaJID, 0, q6web(n, 1), q6web(n, 0))
	h.Data.Conversations[0].MarkedAsUnread = proto.Bool(true)
	a.handleEvent(h)
	q6is(t, acc, 0)
	c, _ := acc.store.GetChat(annaJID.String())
	if !c.MarkedUnread {
		t.Fatal("the mark is gone")
	}
	a.handleEvent(written("L", time.Now()))
	q6is(t, acc, 1, "L")
}

func q6edit(id, body string, server, phone time.Time) *events.Message {
	e := event(annaJID, annaJID, false, id, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(),
		Key: &waCommon.MessageKey{ID: proto.String("A")}, EditedMessage: says(body), TimestampMS: proto.Int64(phone.UnixMilli())}})
	e.Info.Timestamp = server.Truncate(time.Second)
	return e
}

// changed before linking, on a phone whose clock is five minutes ahead; then changed again
func TestQ7HistoryEditThenLater(t *testing.T) {
	m, _, a := linkedPhone(t)
	now := time.Now()
	w := web(annaJID, "A", false, annaJID, now.Unix()-120, &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
		ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("A")},
			EditedMessage: says("once"), TimestampMS: proto.Int64(now.Add(4 * time.Minute).UnixMilli())}}}})
	a.handleEvent(hist(annaJID, 0, w))
	g := messages(t, m, annaJID)
	t.Log(g[0].Body, g[0].EditedAt)
	a.handleEvent(q6edit("e", "twice", now, now.Add(5*time.Minute)))
	if g = messages(t, m, annaJID); g[0].Body != "twice" {
		t.Fatalf("%q", g[0].Body)
	}
}
