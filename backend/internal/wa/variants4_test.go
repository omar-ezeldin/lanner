package wa

import (
	"fmt"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

func TestF1SameSecond(t *testing.T) {
	_, acc, a := linkedPhone(t)
	at := time.Now().Add(-time.Minute).Truncate(time.Second)
	a.handleEvent(written("OLD", at))
	a.handleEvent(readSelf("OLD"))
	a.handleEvent(written("NEW", at))
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Fatalf("unread %d, want 1", u)
	}
}
func TestF2PhoneClockAhead(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(written("OLD", time.Now().Add(-time.Hour)))
	a.handleEvent(&events.MarkChatAsRead{JID: annaJID, Timestamp: time.Now().Add(10 * time.Minute), Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true)}})
	a.handleEvent(written("NEW", time.Now()))
	a.handleEvent(written("NEW2", time.Now().Add(time.Minute)))
	if u := unreadOf(t, acc, annaJID); u != 2 {
		t.Fatalf("unread %d, want 2", u)
	}
}
func TestF3LineReplacedByReadHistory(t *testing.T) {
	quick(t)
	_, acc, a := linkedPhone(t)
	a.handleEvent(lostOne("L"))
	until(t, "no line", func() bool { return acc.store.HasMessage("L") })
	time.Sleep(20 * time.Millisecond)
	a.handleEvent(hist(annaJID, 0, web(annaJID, "L", false, annaJID, time.Now().Unix(), says("here"))))
	g, _ := acc.store.GetMessage("L")
	if u := unreadOf(t, acc, annaJID); g.Status == domain.MessageStatusRead && u != 0 {
		t.Fatalf("message %s, unread %d", g.Status, u)
	}
}
func TestF4DeleteForMeOfOldOne(t *testing.T) {
	_, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 1000
	a.handleEvent(hist(annaJID, 2, web(annaJID, "H3", false, annaJID, n+3, says("3")), web(annaJID, "H2", false, annaJID, n+2, says("2")), web(annaJID, "H1", false, annaJID, n+1, says("1"))))
	a.handleEvent(hist(annaJID, 2, web(annaJID, "H0", false, annaJID, n, says("0"))))
	a.handleEvent(&events.DeleteForMe{ChatJID: annaJID, MessageID: "H0", Timestamp: time.Now()})
	if u := unreadOf(t, acc, annaJID); u != 2 {
		t.Fatalf("unread %d, want 2: only a read one was deleted", u)
	}
}
func TestF5EditOnPhoneAfterEditHere(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(event(annaJID, meJID, true, "MINE", says("one")))
	_, _ = acc.store.EditMessageAt(annaJID.String(), "MINE", "here", domain.FormatTimestamp(time.Now().Add(-30*time.Second))) // the time WhatsApp gave
	c := event(annaJID, meJID, true, "e", &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(),
		Key: &waCommon.MessageKey{ID: proto.String("MINE")}, EditedMessage: says("phone, later"), TimestampMS: proto.Int64(time.Now().Add(-20 * time.Second).UnixMilli())}})
	c.Info.Timestamp = time.Now().Add(-20 * time.Second)
	a.handleEvent(c)
	if g := messages(t, m, annaJID); g[0].Body != "phone, later" {
		t.Fatalf("%q", g[0].Body)
	}
}
func TestF6ReadToAcrossMove(t *testing.T) {
	_, acc, a := linkedPhone(t)
	e := event(bobL, bobL, false, "B0", says("x"))
	e.Info.Timestamp = time.Now().Add(-time.Hour)
	a.handleEvent(e)
	a.handleEvent(&events.MarkChatAsRead{JID: bobL, Timestamp: time.Now(), Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true), MessageRange: upTo(time.Now().Add(-5 * time.Minute))}})
	e = event(bobL, bobL, false, "B1", says("x"))
	e.Info.Timestamp, e.Info.SenderAlt = time.Now().Add(-10*time.Minute), bobN
	a.handleEvent(e)
	if u := unreadOf(t, acc, bobN); u != 0 {
		t.Fatalf("unread %d", u)
	}
}
func TestF7Stranger(t *testing.T) {
	m, _, a := linkedPhone(t)
	x := func(from, alt types.JID, chat types.JID, k waE2E.ProtocolMessage_Type) {
		e := event(chat, from, false, "x"+from.User+chat.User+k.String(), &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: k.Enum(), Key: &waCommon.MessageKey{ID: proto.String("A")}, EditedMessage: says("bad")}})
		e.Info.SenderAlt = alt
		a.handleEvent(e)
	}
	for _, k := range []waE2E.ProtocolMessage_Type{waE2E.ProtocolMessage_REVOKE, waE2E.ProtocolMessage_MESSAGE_EDIT} {
		x(bobL, types.EmptyJID, bobL, k)
		x(bobL, bobN, bobL, k)
		x(bobL, bobN, club, k)
		x(benJID, types.EmptyJID, benJID, k)
	}
	a.handleEvent(event(club, annaLID, false, "A", says("mine")))
	if g := messages(t, m, club); g[0].Deleted || g[0].Body != "mine" {
		t.Fatalf("%+v", g[0])
	}
}
func TestF8ReactionFromAnotherChat(t *testing.T) {
	m, _, a := linkedPhone(t)
	r := &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("A")}, Text: proto.String("👎")}}
	a.handleEvent(event(club, annaLID, false, "A", says("mine")))
	a.handleEvent(event(benJID, benJID, false, "r", r))
	if g := messages(t, m, club); len(g[0].Reactions) != 0 {
		t.Fatalf("somebody outside the group: %+v", g[0].Reactions)
	}
}
func TestF9RevokedLineInHistory(t *testing.T) {
	quick(t)
	_, acc, a := linkedPhone(t)
	a.handleEvent(lostOne("L"))
	until(t, "no line", func() bool { return acc.store.HasMessage("L") })
	time.Sleep(20 * time.Millisecond)
	a.handleEvent(change("L", waE2E.ProtocolMessage_REVOKE, nil))
	a.handleEvent(hist(annaJID, 1, web(annaJID, "L", false, annaJID, time.Now().Unix(), says("secret"))))
	if g, _ := acc.store.GetMessage("L"); !g.Deleted {
		t.Fatal("back")
	}
}
func TestG1Large(t *testing.T) {
	_, acc, a := linkedPhone(t)
	_ = acc.store.AddChat(domain.ChatSummary{ID: "c@g.us", Title: "c", IsGroup: true}, true)
	thumb := make([]byte, 4000)
	for i := range thumb {
		thumb[i] = 'a'
	}
	for p := range 20 {
		var b []domain.MessageRecord
		for i := range 2000 {
			b = append(b, domain.MessageRecord{ID: fmt.Sprint("p", p, "-", i), ChatID: "c@g.us", Kind: domain.MessageKindImage, Body: "x", CreatedAt: nowISO(), Raw: thumb,
				Media: &domain.MediaAttachment{MediaID: "m", PreviewURL: string(thumb)}})
		}
		if err := acc.store.UpsertMessagesBatch(b); err != nil {
			t.Fatal(err)
		}
	}
	s := time.Now()
	acc.store.Lines(waitingText)
	t.Logf("Lines over 40000: %v", time.Since(s))
	h := &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(50)}
	for i := range 1500 {
		j := types.NewJID(fmt.Sprint(1555100000+i), types.DefaultUserServer)
		c := &waHistorySync.Conversation{ID: proto.String(j.String())}
		for k := range 4 {
			c.Messages = append(c.Messages, web(j, fmt.Sprint("h", i, "-", k), false, j, time.Now().Unix()-int64(k), says("x")))
		}
		h.Conversations = append(h.Conversations, c)
	}
	s = time.Now()
	for _, c := range h.Conversations {
		j, _ := types.ParseJID(c.GetID())
		a.here(t.Context(), j, types.EmptyJID)
	}
	t.Logf("here x1500: %v", time.Since(s))
	s = time.Now()
	a.handleEvent(&events.HistorySync{Data: h})
	t.Logf("history 1500 chats, 6000 messages: %v", time.Since(s))
}

var _ = store.Unread{}
