package wa

import (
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

func written(id string, at time.Time) *events.Message {
	evt := event(annaJID, annaJID, false, id, says(id))
	evt.Info.Timestamp = at
	return evt
}

func upTo(at time.Time) *waSyncAction.SyncActionMessageRange {
	return &waSyncAction.SyncActionMessageRange{LastMessageTimestamp: proto.Int64(at.Unix())}
}

func ids(list []domain.MessageRecord) (out []string) {
	for _, m := range list {
		out = append(out, m.ID)
	}
	return
}

// What the phone did to a chat goes only as far as it had come then: messages often arrive before the news of it.
func TestThePhonesWordGoesOnlySoFar(t *testing.T) {
	now := time.Now()
	old, news := now.Add(-10*time.Minute), now.Add(-time.Minute)
	for name, evt := range map[string]any{
		"delete":               &events.DeleteChat{JID: annaJID, Timestamp: now.Add(-5 * time.Minute), Action: &waSyncAction.DeleteChatAction{MessageRange: upTo(old)}},
		"clear":                &events.ClearChat{JID: annaJID, Timestamp: now.Add(-5 * time.Minute), Action: &waSyncAction.ClearChatAction{MessageRange: upTo(old)}},
		"delete without range": &events.DeleteChat{JID: annaJID, Timestamp: now.Add(-5 * time.Minute), Action: &waSyncAction.DeleteChatAction{}},
	} {
		t.Run(name, func(t *testing.T) {
			m, acc, a := linkedPhone(t)
			a.handleEvent(written("OLD", old))
			a.handleEvent(written("NEW", news))
			a.handleEvent(evt)
			if got := ids(messages(t, m, annaJID)); len(got) != 1 || got[0] != "NEW" {
				t.Fatalf("left: %v", got)
			}
			chat, err := acc.store.GetChat(annaJID.String())
			if err != nil || chat.UnreadCount != 1 || chat.LastMessage == nil || chat.LastMessage.ID != "NEW" {
				t.Fatalf("chat: %+v %v", chat.ChatSummary, err)
			}
		})
	}
	t.Run("nothing newer", func(t *testing.T) {
		_, acc, a := linkedPhone(t)
		a.handleEvent(written("OLD", old))
		a.handleEvent(&events.DeleteChat{JID: annaJID, Timestamp: now, Action: &waSyncAction.DeleteChatAction{MessageRange: upTo(old)}})
		if acc.store.HasChat(annaJID.String()) {
			t.Fatal("the chat is still there")
		}
	})
	mine := event(annaJID, meJID, true, "MINE", says("late"))
	mine.Info.Timestamp = now.Add(-5 * time.Minute)
	for name, evt := range map[string]any{
		"read": &events.MarkChatAsRead{JID: annaJID, Timestamp: now.Add(-5 * time.Minute), Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true), MessageRange: upTo(old)}},
		"receipt": &events.Receipt{MessageSource: types.MessageSource{Chat: annaJID, Sender: meJID, IsFromMe: true}, Type: types.ReceiptTypeReadSelf,
			MessageIDs: []string{"OLD"}, Timestamp: now},
		"own message": mine,
	} {
		t.Run(name, func(t *testing.T) {
			_, acc, a := linkedPhone(t)
			a.handleEvent(written("OLD", old))
			a.handleEvent(written("NEW", news))
			a.handleEvent(evt)
			chat, err := acc.store.GetChat(annaJID.String())
			if err != nil || chat.UnreadCount != 1 {
				t.Fatalf("unread %d, want 1 (%v)", chat.UnreadCount, err)
			}
		})
	}
	t.Run("read to the end", func(t *testing.T) {
		_, acc, a := linkedPhone(t)
		a.handleEvent(written("OLD", old))
		a.handleEvent(&events.MarkChatAsRead{JID: annaJID, Timestamp: now, Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true), MessageRange: upTo(old)}})
		if chat, _ := acc.store.GetChat(annaJID.String()); chat.UnreadCount != 0 {
			t.Fatalf("unread %d", chat.UnreadCount)
		}
	})
}

func TestOldChatsHaveWhatWasEdited(t *testing.T) {
	m, _, a := linkedPhone(t)
	now := time.Now().Unix() - 1000
	edited := &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("E1")}, EditedMessage: says("new")}}}}
	a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(100),
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(annaJID.String()), Messages: []*waHistorySync.HistorySyncMsg{web(annaJID, "E1", false, annaJID, now, edited)}}}}})
	if got := messages(t, m, annaJID); len(got) != 1 || got[0].ID != "E1" || got[0].Body != "new" {
		t.Fatalf("%+v", got)
	}
}

func TestAnUnknownKindIsNotSilent(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(event(annaJID, annaJID, false, "P", &waE2E.Message{StickerPackMessage: &waE2E.StickerPackMessage{Name: proto.String("Cats")}}))
	a.handleEvent(event(annaJID, annaJID, false, "ALBUM", &waE2E.Message{AlbumMessage: &waE2E.AlbumMessage{}}))
	a.handleEvent(event(annaJID, annaJID, false, "KEY", &waE2E.Message{SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}}))
	got := messages(t, m, annaJID)
	if len(got) != 1 || got[0].ID != "P" || got[0].Kind != domain.MessageKindSystem || got[0].Body == "" {
		t.Fatalf("%+v", got)
	}
	if chat, _ := acc.store.GetChat(annaJID.String()); chat.UnreadCount != 1 {
		t.Fatalf("unread %d", chat.UnreadCount)
	}
	a.handleEvent(event(annaJID, annaJID, false, "I", &waE2E.Message{InstantImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg")}}))
	if got := messages(t, m, annaJID); len(got) != 2 || got[1].Kind != domain.MessageKindImage {
		t.Fatalf("instant photo: %+v", got)
	}
}

// A person has two addresses, and the phone may have written the old word under the other one.
func TestTheNewestPlaceCounts(t *testing.T) {
	_, _, a := linkedPhone(t)
	ctx := t.Context()
	book := placeBook{rows: map[types.JID]types.LocalChatSettings{}}
	a.cli.Store.ChatSettings = book
	if err := a.cli.Store.LIDs.PutLIDMapping(ctx, annaLID, annaJID); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	_ = book.PutPinned(ctx, annaLID, true)
	_ = book.PutArchived(ctx, annaJID, true)
	a.handleEvent(&events.Pin{JID: annaLID, Timestamp: now.Add(-time.Hour), Action: &waSyncAction.PinAction{Pinned: proto.Bool(true)}})
	_ = book.PutPinned(ctx, annaJID, false)
	a.handleEvent(&events.Pin{JID: annaJID, Timestamp: now, Action: &waSyncAction.PinAction{Pinned: proto.Bool(false)}})
	_ = book.PutArchived(ctx, annaLID, false)
	a.handleEvent(&events.Archive{JID: annaLID, Timestamp: now, Action: &waSyncAction.ArchiveChatAction{Archived: proto.Bool(false)}})
	if pinned, archived, _, _, found := a.Place(ctx, annaJID.String()); !found || pinned || archived {
		t.Fatalf("pinned %v archived %v", pinned, archived)
	}
	// The old word comes once more
	_ = book.PutPinned(ctx, annaLID, true)
	a.handleEvent(&events.Pin{JID: annaLID, Timestamp: now.Add(-time.Hour), Action: &waSyncAction.PinAction{Pinned: proto.Bool(true)}})
	if pinned, _, _, _, _ := a.Place(ctx, annaJID.String()); pinned {
		t.Fatal("the old pin came back")
	}
}

func change(id string, what waE2E.ProtocolMessage_Type, to *waE2E.Message) *events.Message {
	return event(annaJID, annaJID, false, id+"-x", &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: what.Enum(), Key: &waCommon.MessageKey{ID: proto.String(id)}, EditedMessage: to}})
}

func TestAChangeWaitsForItsMessage(t *testing.T) {
	was := waitingPause
	waitingPause = 30 * time.Millisecond
	defer func() { waitingPause = was }()
	m, _, a := linkedPhone(t)
	lost := func(id string) {
		a.handleEvent(&events.UndecryptableMessage{Info: written(id, time.Now()).Info})
	}
	one := func(id string) domain.MessageRecord {
		for _, r := range messages(t, m, annaJID) {
			if r.ID == id {
				return r
			}
		}
		return domain.MessageRecord{}
	}

	lost("GONE")
	a.handleEvent(change("GONE", waE2E.ProtocolMessage_REVOKE, nil))
	until(t, "the line never came", func() bool { return one("GONE").ID != "" })
	until(t, "taken back, and still a line", func() bool { return one("GONE").Deleted })
	a.handleEvent(written("GONE", time.Now()))
	if r := one("GONE"); !r.Deleted {
		t.Fatalf("taken back, and there again: %+v", r)
	}

	lost("EDIT")
	until(t, "no line", func() bool { return one("EDIT").Kind == domain.MessageKindSystem })
	a.handleEvent(change("EDIT", waE2E.ProtocolMessage_MESSAGE_EDIT, says("better")))
	a.handleEvent(event(annaJID, annaJID, false, "EDIT-r", &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("EDIT")}, Text: proto.String("👍")}}))
	a.handleEvent(written("EDIT", time.Now()))
	if r := one("EDIT"); r.Kind != domain.MessageKindText || r.Body != "better" || len(r.Reactions) != 1 {
		t.Fatalf("%+v", r)
	}

	// In the wrong order, without a gap
	a.handleEvent(change("LATE", waE2E.ProtocolMessage_MESSAGE_EDIT, says("second")))
	a.handleEvent(written("LATE", time.Now()))
	if r := one("LATE"); r.Body != "second" {
		t.Fatalf("%+v", r)
	}
}

func TestATickFindsAChatThatGotItsNumber(t *testing.T) {
	m, acc, a := linkedPhone(t)
	bob := types.NewJID("990077", types.HiddenUserServer)
	number := types.NewJID("15550177", types.DefaultUserServer)
	a.handleEvent(event(bob, bob, false, "B1", says("hi")))
	mine := event(bob, meLID, true, "B2", says("hello"))
	a.handleEvent(mine)
	if !acc.store.HasChat(bob.String()) {
		t.Fatal("not under the hidden address")
	}
	a.handleEvent(&events.Receipt{MessageSource: types.MessageSource{Chat: bob, Sender: bob, SenderAlt: number}, Type: types.ReceiptTypeDelivered, MessageIDs: []string{"B2"}, Timestamp: time.Now()})
	got := messages(t, m, number)
	if len(got) != 2 || got[1].Status != domain.MessageStatusDelivered {
		t.Fatalf("%+v", got)
	}
}
