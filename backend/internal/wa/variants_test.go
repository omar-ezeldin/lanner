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
)

var (
	bobL = types.NewJID("990077", types.HiddenUserServer)
	bobN = types.NewJID("15550177", types.DefaultUserServer)
)

func readSelf(ids ...string) *events.Receipt {
	return &events.Receipt{MessageSource: types.MessageSource{Chat: annaJID, Sender: meJID, IsFromMe: true}, Type: types.ReceiptTypeReadSelf, MessageIDs: ids, Timestamp: time.Now()}
}
func hist(chat types.JID, unread uint32, msgs ...*waHistorySync.HistorySyncMsg) *events.HistorySync {
	return &events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(50),
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(chat.String()), UnreadCount: &unread, Messages: msgs}}}}
}
func quick(t *testing.T) {
	was := waitingPause
	waitingPause = 30 * time.Millisecond
	t.Cleanup(func() { time.Sleep(60 * time.Millisecond); waitingPause = was })
}
func unreadOf(t *testing.T, acc *managedAccount, j types.JID) int {
	c, err := acc.store.GetChat(j.String())
	if err != nil {
		t.Logf("no chat: %v", err)
		return -1
	}
	return c.UnreadCount
}
func lostOne(id string) *events.UndecryptableMessage {
	return &events.UndecryptableMessage{Info: written(id, time.Now()).Info}
}

func TestC1Twice(t *testing.T) {
	m, acc, a := linkedPhone(t)
	now := time.Now()
	for i := range 6 {
		a.handleEvent(written(fmt.Sprint("O", i), now.Add(time.Duration(i-10)*time.Minute)))
	}
	d := &events.ClearChat{JID: annaLID, Timestamp: now, Action: &waSyncAction.ClearChatAction{MessageRange: upTo(now.Add(-8 * time.Minute))}}
	a.handleEvent(d)
	a.handleEvent(d)
	if g := ids(messages(t, m, annaJID)); len(g) != 3 || unreadOf(t, acc, annaJID) != 3 {
		t.Fatal(g, unreadOf(t, acc, annaJID))
	}
}
func TestC2ReadFirstThenOldMessage(t *testing.T) {
	_, acc, a := linkedPhone(t)
	now := time.Now()
	a.handleEvent(written("O1", now.Add(-20*time.Minute)))
	a.handleEvent(&events.MarkChatAsRead{JID: annaJID, Timestamp: now, Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true), MessageRange: upTo(now.Add(-5 * time.Minute))}})
	a.handleEvent(written("O2", now.Add(-10*time.Minute)))
	if n := unreadOf(t, acc, annaJID); n != 0 {
		t.Fatalf("unread %d", n)
	}
}
func TestC2UnknownFirstInReceipt(t *testing.T) {
	_, acc, a := linkedPhone(t)
	now := time.Now()
	a.handleEvent(written("OLD", now.Add(-10*time.Minute)))
	a.handleEvent(written("NEW", now.Add(-time.Minute)))
	a.handleEvent(readSelf("NOTHERE", "OLD"))
	if n := unreadOf(t, acc, annaJID); n != 1 {
		t.Fatalf("unread %d, want 1", n)
	}
}
func TestC2UnknownLastInReceipt(t *testing.T) {
	_, acc, a := linkedPhone(t)
	now := time.Now()
	a.handleEvent(written("OLD", now.Add(-10*time.Minute)))
	a.handleEvent(written("NEW", now.Add(-time.Minute)))
	a.handleEvent(readSelf("OLD", "NOTHERE"))
	if n := unreadOf(t, acc, annaJID); n != 1 {
		t.Fatalf("unread %d, want 1", n)
	}
}
func TestC2ReadBeforeLine(t *testing.T) {
	quick(t)
	_, acc, a := linkedPhone(t)
	a.handleEvent(written("OLD", time.Now().Add(-10*time.Minute)))
	a.handleEvent(lostOne("L"))
	a.handleEvent(readSelf("L", "OLD"))
	until(t, "no line", func() bool { return acc.store.HasMessage("L") })
	time.Sleep(20 * time.Millisecond)
	if n := unreadOf(t, acc, annaJID); n != 0 {
		t.Errorf("unread after line %d", n)
	}
	a.handleEvent(written("L", time.Now()))
	if n := unreadOf(t, acc, annaJID); n != 0 {
		t.Errorf("unread after real one %d", n)
	}
}
func TestC2LineReadOnPhoneThenReal(t *testing.T) {
	quick(t)
	_, acc, a := linkedPhone(t)
	a.handleEvent(lostOne("L"))
	until(t, "no line", func() bool { return acc.store.HasMessage("L") })
	time.Sleep(20 * time.Millisecond)
	a.handleEvent(readSelf("L"))
	a.handleEvent(written("L", time.Now()))
	if n := unreadOf(t, acc, annaJID); n != 0 {
		t.Errorf("unread after real one %d", n)
	}
}
func TestC2OwnAnswerClearsMark(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(written("O", time.Now().Add(-time.Minute)))
	a.handleEvent(&events.MarkChatAsRead{JID: annaLID, Timestamp: time.Now(), Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(false)}})
	c, _ := acc.store.GetChat(annaJID.String())
	if !c.MarkedUnread {
		t.Fatal("not marked")
	}
	a.handleEvent(event(annaJID, meJID, true, "MINE", says("x")))
	if c, _ = acc.store.GetChat(annaJID.String()); c.MarkedUnread {
		t.Fatal("still marked unread after own answer")
	}
}
func TestC2SendersToldOfUnread(t *testing.T) {
	m, acc, a := linkedPhone(t)
	_ = m.SetQuiet(false)
	now := time.Now()
	a.handleEvent(written("OLD", now.Add(-10*time.Minute)))
	a.handleEvent(written("NEW", now.Add(-time.Minute)))
	if err := m.MarkRead("acc", annaJID.String(), "OLD"); err != nil {
		t.Fatal(err)
	}
	r, _ := acc.store.UnsentReads()
	if len(r[annaJID.String()]) != 1 || unreadOf(t, acc, annaJID) != 1 {
		t.Fatalf("%v unread %d", r, unreadOf(t, acc, annaJID))
	}
}
func TestC2HistoryUnread(t *testing.T) {
	_, acc, a := linkedPhone(t)
	n := time.Now().Unix() - 1000
	a.handleEvent(hist(annaJID, 2, web(annaJID, "H3", false, annaJID, n+3, says("3")), web(annaJID, "H2", false, annaJID, n+2, says("2")), web(annaJID, "H1", false, annaJID, n+1, says("1"))))
	a.handleEvent(hist(annaJID, 2, web(annaJID, "H0", false, annaJID, n, says("0")), web(annaJID, "H-", false, annaJID, n-1, says("-"))))
	a.handleEvent(readSelf("H2"))
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Fatalf("unread %d", u)
	}
	a.handleEvent(written("N", time.Now()))
	if u := unreadOf(t, acc, annaJID); u != 2 {
		t.Fatalf("unread %d", u)
	}
}
func TestC2LidChatMappingLearnedLater(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "B1", says("hi")))
	_ = a.cli.Store.LIDs.PutLIDMapping(t.Context(), bobL, bobN)
	a.handleEvent(&events.MarkChatAsRead{JID: bobL, Timestamp: time.Now(), Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true)}})
	if u := unreadOf(t, acc, bobN); u != 0 {
		t.Errorf("read on the phone, unread %d", u)
	}
	a.handleEvent(&events.DeleteChat{JID: bobL, Timestamp: time.Now(), Action: &waSyncAction.DeleteChatAction{}})
	if acc.store.HasChat(bobL.String()) || acc.store.HasChat(bobN.String()) {
		t.Errorf("deleted on the phone, still here")
	}
}
func TestC3LineThenHistory(t *testing.T) {
	quick(t)
	_, acc, a := linkedPhone(t)
	a.handleEvent(lostOne("L"))
	until(t, "no line", func() bool { return acc.store.HasMessage("L") })
	time.Sleep(20 * time.Millisecond)
	a.handleEvent(hist(annaJID, 1, web(annaJID, "L", false, annaJID, time.Now().Unix(), says("here"))))
	if g, _ := acc.store.GetMessage("L"); g.Body != "here" {
		t.Fatalf("%q", g.Body)
	}
}
func TestC7ChangeThenHistory(t *testing.T) {
	m, _, a := linkedPhone(t)
	n := time.Now().Unix() - 100
	a.handleEvent(change("H1", waE2E.ProtocolMessage_REVOKE, nil))
	a.handleEvent(change("H2", waE2E.ProtocolMessage_MESSAGE_EDIT, says("new")))
	a.handleEvent(hist(annaJID, 0, web(annaJID, "H2", false, annaJID, n+1, says("old")), web(annaJID, "H1", false, annaJID, n, says("secret"))))
	g := messages(t, m, annaJID)
	if !g[0].Deleted {
		t.Errorf("taken back, and shown: %q", g[0].Body)
	}
	if g[1].Body != "new" {
		t.Errorf("edit lost: %q", g[1].Body)
	}
}
func TestC3EditedCaptionOfDocument(t *testing.T) {
	m, _, a := linkedPhone(t)
	doc := &waE2E.Message{DocumentWithCaptionMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{
		Caption: proto.String("new"), FileName: proto.String("a.pdf"), Mimetype: proto.String("application/pdf")}}}}
	ed := &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("E1")}, EditedMessage: doc}}}}
	a.handleEvent(hist(annaJID, 0, web(annaJID, "E1", false, annaJID, time.Now().Unix()-9, ed)))
	if g := messages(t, m, annaJID); len(g) != 1 {
		t.Errorf("history: the document is gone")
	}
	a.handleEvent(event(annaJID, annaJID, false, "D", &waE2E.Message{DocumentWithCaptionMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{Caption: proto.String("old"), FileName: proto.String("a.pdf")}}}}))
	a.handleEvent(change("D", waE2E.ProtocolMessage_MESSAGE_EDIT, doc))
	for _, r := range messages(t, m, annaJID) {
		if r.ID == "D" && r.Body != "new" {
			t.Errorf("live: %q", r.Body)
		}
	}
}
func TestC3EditedMark(t *testing.T) {
	m, _, a := linkedPhone(t)
	ed := &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{TimestampMS: proto.Int64(time.Now().UnixMilli()),
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("E1")}, EditedMessage: says("n")}}}}
	a.handleEvent(hist(annaJID, 0, web(annaJID, "E1", false, annaJID, time.Now().Unix()-9, ed)))
	if g := messages(t, m, annaJID); g[0].EditedAt == "" {
		t.Fatal("doesn't say it was edited")
	}
}
func TestC3EditWithoutKeyLosesAll(t *testing.T) {
	m, _, a := linkedPhone(t)
	ed := &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), EditedMessage: says("n")}}}}
	n := time.Now().Unix() - 100
	a.handleEvent(hist(annaJID, 0, web(annaJID, "E1", false, annaJID, n, ed), web(annaJID, "G1", false, annaJID, n-1, says("good"))))
	if g := messages(t, m, annaJID); len(g) < 1 {
		t.Fatal("one odd message, and nothing of this load is here")
	}
}
func TestC3Kinds(t *testing.T) {
	m, _, a := linkedPhone(t)
	n := time.Now().Unix() - 100
	img := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: proto.String("s"), Mimetype: proto.String("image/jpeg")}}
	fp := func(x *waE2E.Message) *waE2E.FutureProofMessage { return &waE2E.FutureProofMessage{Message: x} }
	poll := &waE2E.Message{PollCreationMessageV3: &waE2E.PollCreationMessage{Name: proto.String("q"), Options: []*waE2E.PollCreationMessage_Option{{OptionName: proto.String("a")}}}}
	eph := &waE2E.Message{EphemeralMessage: fp(&waE2E.Message{ViewOnceMessageV2: fp(img)})}
	dev := &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{Message: says("dev")}}
	doc := &waE2E.Message{DocumentWithCaptionMessage: fp(&waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{Caption: proto.String("c")}})}
	a.handleEvent(hist(annaJID, 0, web(annaJID, "K5", false, annaJID, n+5, doc), web(annaJID, "K4", true, meJID, n+4, dev), web(annaJID, "K3", false, annaJID, n+3, eph), web(annaJID, "K2", false, annaJID, n+2, poll), web(annaJID, "K1", false, annaJID, n+1, img)))
	g := messages(t, m, annaJID)
	for _, r := range g {
		t.Logf("%s %s %q once=%q", r.ID, r.Kind, r.Body, r.ViewOnce)
	}
	if len(g) != 5 || g[2].ViewOnce != "photo" {
		t.Fatal(len(g))
	}
}
func TestC4LineThatWasTechnical(t *testing.T) {
	quick(t)
	_, acc, a := linkedPhone(t)
	a.handleEvent(written("M", time.Now().Add(-time.Hour)))
	a.handleEvent(lostOne("R"))
	until(t, "no line", func() bool { return acc.store.HasMessage("R") })
	time.Sleep(20 * time.Millisecond)
	a.handleEvent(event(annaJID, annaJID, false, "R", &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("M")}, Text: proto.String("👍")}}))
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Fatalf("unread %d, want 1", u)
	}
}
func TestC6ReceiptBeforeOwnMessageFromPhone(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(written("M", time.Now().Add(-time.Hour)))
	a.handleEvent(&events.Receipt{MessageSource: types.MessageSource{Chat: annaJID, Sender: annaJID}, Type: types.ReceiptTypeRead, MessageIDs: []string{"MINE"}, Timestamp: time.Now()})
	a.handleEvent(event(annaJID, meJID, true, "MINE", says("x")))
	if g := messages(t, m, annaJID); g[1].Status != domain.MessageStatusRead {
		t.Fatal(g[1].Status)
	}
}
func TestC7ChangeAcrossMove(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "x", &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: &waCommon.MessageKey{ID: proto.String("S")}}}))
	late := event(bobL, bobL, false, "S", says("secret"))
	late.Info.SenderAlt = bobN
	a.handleEvent(late)
	if g := messages(t, m, bobN); len(g) != 1 || !g[0].Deleted {
		t.Fatalf("taken back and shown: %+v", g)
	}
}
func TestC7Order(t *testing.T) {
	m, _, a := linkedPhone(t)
	react := func(id, e string) {
		a.handleEvent(event(annaJID, annaJID, false, "r"+e, &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: &id}, Text: &e}}))
	}
	a.handleEvent(change("A", waE2E.ProtocolMessage_MESSAGE_EDIT, says("1")))
	a.handleEvent(change("A", waE2E.ProtocolMessage_MESSAGE_EDIT, says("2")))
	react("A", "👍")
	react("A", "")
	a.handleEvent(written("A", time.Now()))
	a.handleEvent(change("B", waE2E.ProtocolMessage_REVOKE, nil))
	react("B", "👍")
	a.handleEvent(written("B", time.Now()))
	g := messages(t, m, annaJID)
	if g[0].Body != "2" || len(g[0].Reactions) != 0 {
		t.Errorf("%+v", g[0])
	}
	if !g[1].Deleted || len(g[1].Reactions) != 0 {
		t.Errorf("reaction on a taken-back message: %+v", g[1])
	}
}
func TestC7OlderEditLast(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(written("A", time.Now()))
	e := func(s string, at time.Time) {
		c := change("A", waE2E.ProtocolMessage_MESSAGE_EDIT, says(s))
		c.Message.ProtocolMessage.TimestampMS = proto.Int64(at.UnixMilli())
		a.handleEvent(c)
	}
	e("newest", time.Now())
	e("older", time.Now().Add(-time.Minute))
	if g := messages(t, m, annaJID); g[0].Body != "newest" {
		t.Fatal(g[0].Body)
	}
}
func TestC7PinBefore(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(event(annaJID, annaJID, false, "p", &waE2E.Message{PinInChatMessage: &waE2E.PinInChatMessage{Key: &waCommon.MessageKey{ID: proto.String("A")}, Type: waE2E.PinInChatMessage_PIN_FOR_ALL.Enum()}}))
	a.handleEvent(written("A", time.Now()))
	if g := messages(t, m, annaJID); !g[0].IsPinned {
		t.Fatal("pin lost")
	}
}
func TestC7ManyFromOne(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(written("Z", time.Now()))
	a.handleEvent(change("KEEP", waE2E.ProtocolMessage_REVOKE, nil))
	for i := range 500 {
		a.handleEvent(&events.DeleteForMe{ChatJID: annaJID, MessageID: fmt.Sprint("old", i), Timestamp: time.Now(), FromFullSync: true})
	}
	a.handleEvent(written("KEEP", time.Now()))
	if g, _ := acc.store.GetMessage("KEEP"); !g.Deleted {
		t.Error("pushed out by a full load of 'deleted for me'")
	}
}
func TestC8Archive(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "B1", says("hi")))
	until := domain.FormatTimestamp(time.Now().Add(time.Hour))
	_ = acc.store.SetPlace(bobL.String(), true, true, true, &until)
	e := event(bobL, bobL, false, "B2", says("hi"))
	e.Info.SenderAlt = bobN
	a.handleEvent(e)
	c, err := acc.store.GetChat(bobN.String())
	if err != nil || !c.IsArchived || !c.IsPinned || !c.IsMuted || c.UnreadCount != 2 {
		t.Fatalf("archived %v pinned %v muted %v unread %d %v", c.IsArchived, c.IsPinned, c.IsMuted, c.UnreadCount, err)
	}
}
func TestC8MuteForeverShortened(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "B1", says("hi")))
	a.handleEvent(event(bobN, bobN, false, "B0", says("hi")))
	until := domain.FormatTimestamp(time.Now().Add(time.Hour))
	_ = acc.store.SetPlace(bobL.String(), false, false, true, &until)
	_ = acc.store.SetPlace(bobN.String(), false, false, true, nil)
	e := event(bobL, bobL, false, "B2", says("hi"))
	e.Info.SenderAlt = bobN
	a.handleEvent(e)
	if c, _ := acc.store.GetChat(bobN.String()); !c.IsMuted || c.MutedUntil != nil {
		t.Fatalf("muted for good, now until %v", *c.MutedUntil)
	}
}
func TestC8ReactionAndReceipt(t *testing.T) {
	m, _, a := linkedPhone(t)
	r := func(e string, alt types.JID) {
		ev := event(bobL, bobL, false, "r"+e, &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("MINE")}, Text: &e}})
		ev.Info.SenderAlt = alt
		a.handleEvent(ev)
	}
	rc := func(alt types.JID, ty types.ReceiptType) {
		a.handleEvent(&events.Receipt{MessageSource: types.MessageSource{Chat: bobL, Sender: bobL, SenderAlt: alt}, Type: ty, MessageIDs: []string{"MINE"}, Timestamp: time.Now()})
	}
	a.handleEvent(event(bobL, meLID, true, "MINE", says("hello")))
	rc(types.EmptyJID, types.ReceiptTypeDelivered)
	r("👍", types.EmptyJID)
	rc(bobN, types.ReceiptTypeRead)
	r("❤️", bobN)
	g := messages(t, m, bobN)
	if len(g[0].Reactions) != 1 {
		t.Errorf("one person, %d reactions", len(g[0].Reactions))
	}
	r("", bobN)
	if g = messages(t, m, bobN); len(g[0].Reactions) != 0 {
		t.Errorf("taken away, still %d", len(g[0].Reactions))
	}
	if i, _ := m.MessageInfo("acc", bobN.String(), "MINE"); i.ReadAt == "" {
		t.Errorf("read, but the info says %+v", i)
	}
}
func TestC8HistoryMakesTwo(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "B1", says("hi")))
	h := hist(bobL, 0, web(bobL, "H", false, bobL, time.Now().Unix()-50, says("old")))
	h.Data.Conversations[0].PnJID = proto.String(bobN.String())
	a.handleEvent(h)
	if acc.store.HasChat(bobL.String()) && acc.store.HasChat(bobN.String()) {
		t.Fatal("the same person twice in the list")
	}
}
func TestC8LineMakesTwo(t *testing.T) {
	quick(t)
	_, acc, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "B1", says("hi")))
	i := event(bobL, bobL, false, "L", says("")).Info
	i.SenderAlt = bobN
	a.handleEvent(&events.UndecryptableMessage{Info: i})
	until(t, "no line", func() bool { return acc.store.HasMessage("L") })
	time.Sleep(20 * time.Millisecond)
	if acc.store.HasChat(bobL.String()) && acc.store.HasChat(bobN.String()) {
		t.Fatal("the same person twice in the list")
	}
}
