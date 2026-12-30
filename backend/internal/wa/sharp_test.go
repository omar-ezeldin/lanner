package wa

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func smallPhoto(caption string) *waE2E.Message {
	return &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), Caption: proto.String(caption), DirectPath: proto.String("/small"),
		MediaKey: []byte("s"), FileLength: proto.Uint64(100), Width: proto.Uint32(1600), Height: proto.Uint32(1200)}}
}

func sharpPhoto(of string, how waE2E.MessageAssociation_AssociationType) *waE2E.Message {
	return &waE2E.Message{
		MessageContextInfo: &waE2E.MessageContextInfo{MessageAssociation: &waE2E.MessageAssociation{AssociationType: how.Enum(), ParentMessageKey: &waCommon.MessageKey{ID: proto.String(of)}}},
		AssociatedChildMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), DirectPath: proto.String("/sharp"),
			MediaKey: []byte("h"), FileLength: proto.Uint64(900), Width: proto.Uint32(4160), Height: proto.Uint32(3123)}}}}
}

const inHD = waE2E.MessageAssociation_HD_IMAGE_DUAL_UPLOAD

func TestPhotoInHDIsOneMessage(t *testing.T) {
	left := func(m *Manager) (out []domain.MessageRecord) {
		for _, g := range messages(t, m, annaJID) {
			if !g.Deleted {
				out = append(out, g)
			}
		}
		return out
	}
	one := func(t *testing.T, m *Manager, acc *managedAccount, unread int) {
		t.Helper()
		g := left(m)
		if len(g) != 1 || g[0].ID != "P" || g[0].Body != "sea" || g[0].Media.Width != 4160 || g[0].Media.SizeBytes != 900 {
			t.Fatalf("want one sharp photo with its words: %+v", g)
		}
		var raw waE2E.Message
		if err := proto.Unmarshal(acc.store.Raw("P"), &raw); err != nil || raw.GetImageMessage().GetDirectPath() != "/sharp" || raw.GetImageMessage().GetCaption() != "sea" {
			t.Fatalf("what is loaded and passed on: %v", &raw)
		}
		if u := unreadOf(t, acc, annaJID); u != unread {
			t.Fatalf("unread %d, want %d", u, unread)
		}
	}
	small, sharp := event(annaJID, annaJID, false, "P", smallPhoto("sea")), event(annaJID, annaJID, false, "H", sharpPhoto("P", inHD))
	t.Run("in order, and again", func(t *testing.T) {
		m, acc, a := linkedPhone(t)
		a.handleEvent(small)
		_ = acc.store.SetFile("P", "0000000000000000000000000000000000000000000000000000000000000001")
		a.handleEvent(sharp)
		a.handleEvent(sharp)
		one(t, m, acc, 1)
		if f, _ := acc.store.MessageFile("P"); f.SHA256 != "" {
			t.Fatal("still the small file")
		}
	})
	t.Run("the sharp one first", func(t *testing.T) {
		m, acc, a := linkedPhone(t)
		a.handleEvent(sharp)
		if g := left(m); len(g) != 1 || g[0].ID != "H" {
			t.Fatalf("lost: %+v", g)
		}
		a.handleEvent(small)
		one(t, m, acc, 1)
	})
	t.Run("own, from the phone", func(t *testing.T) {
		m, acc, a := linkedPhone(t)
		a.handleEvent(event(annaJID, meJID, true, "P", smallPhoto("sea")))
		a.handleEvent(event(annaJID, meJID, true, "H", sharpPhoto("P", inHD)))
		one(t, m, acc, 0)
	})
	t.Run("somebody else's photo stays", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		a.handleEvent(event(annaJID, meJID, true, "P", smallPhoto("sea")))
		a.handleEvent(sharp)
		if g := left(m); len(g) != 2 || g[0].Media.Width+g[1].Media.Width != 1600+4160 {
			t.Fatalf("%+v", g)
		}
	})
	t.Run("a copy for other players", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		a.handleEvent(small)
		a.handleEvent(event(annaJID, annaJID, false, "H", sharpPhoto("P", waE2E.MessageAssociation_AVIF_IMAGE_DUAL_UPLOAD)))
		if g := left(m); len(g) != 1 || g[0].Media.Width != 1600 {
			t.Fatalf("%+v", g)
		}
	})
	t.Run("deleted before", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		a.handleEvent(small)
		a.handleEvent(change("P", waE2E.ProtocolMessage_REVOKE, nil))
		a.handleEvent(sharp)
		if g := left(m); len(g) != 0 {
			t.Fatalf("back again: %+v", g)
		}
	})
	t.Run("in the history", func(t *testing.T) {
		m, acc, a := linkedPhone(t)
		old := func(id string, msg *waE2E.Message) *waHistorySync.HistorySyncMsg {
			return &waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{Key: &waCommon.MessageKey{ID: proto.String(id), RemoteJID: proto.String(annaJID.String())},
				Message: msg, MessageTimestamp: proto.Uint64(uint64(time.Now().Unix()))}}
		}
		a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(100),
			Conversations: []*waHistorySync.Conversation{{ID: proto.String(annaJID.String()), UnreadCount: proto.Uint32(1),
				Messages: []*waHistorySync.HistorySyncMsg{old("H", sharpPhoto("P", inHD)), old("P", smallPhoto("sea"))}}}}})
		one(t, m, acc, 1)
	})
}
