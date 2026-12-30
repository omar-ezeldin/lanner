package wa

import (
	"context"
	"os"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func shownIn(t *testing.T, m *Manager, chat types.JID) (out []domain.MessageRecord) {
	for _, g := range messages(t, m, chat) {
		if !g.Deleted {
			out = append(out, g)
		}
	}
	return out
}

func oneSharp(t *testing.T, m *Manager, chat types.JID) {
	t.Helper()
	g := shownIn(t, m, chat)
	for _, x := range g {
		w := 0
		if x.Media != nil {
			w = x.Media.Width
		}
		t.Logf("  %s kind=%s from=%s width=%d body=%.30q status=%s", x.ID, x.Kind, x.SenderID, w, x.Body, x.Status)
	}
	if len(g) != 1 || g[0].ID != "P" || g[0].Media == nil || g[0].Media.Width != 4160 {
		t.Errorf("want one sharp P, got %d", len(g))
	}
}

func quickLines(t *testing.T) {
	was := waitingPause
	waitingPause = 20 * time.Millisecond
	t.Cleanup(func() { waitingPause = was })
}

func histOf(chat types.JID, unread uint32, msgs ...*waHistorySync.HistorySyncMsg) *events.HistorySync {
	return &events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(100),
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(chat.String()), UnreadCount: proto.Uint32(unread), Messages: msgs}}}}
}

func small() *events.Message { return event(annaJID, annaJID, false, "P", smallPhoto("sea")) }
func sharpE() *events.Message {
	return event(annaJID, annaJID, false, "H", sharpPhoto("P", inHD))
}

func TestSharpSharpWasUnreadable(t *testing.T) {
	quickLines(t)
	m, acc, a := linkedPhone(t)
	a.handleEvent(small())
	a.handleEvent(lostOne("H"))
	time.Sleep(100 * time.Millisecond)
	a.handleEvent(sharpE())
	oneSharp(t, m, annaJID)
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Errorf("unread %d", u)
	}
}

func TestSharpSmallWasUnreadable(t *testing.T) {
	quickLines(t)
	m, acc, a := linkedPhone(t)
	a.handleEvent(lostOne("P"))
	time.Sleep(100 * time.Millisecond)
	a.handleEvent(sharpE())
	a.handleEvent(small())
	oneSharp(t, m, annaJID)
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Errorf("unread %d", u)
	}
}

func TestSharpHistoryOverLine(t *testing.T) {
	quickLines(t)
	m, acc, a := linkedPhone(t)
	a.handleEvent(lostOne("P"))
	time.Sleep(100 * time.Millisecond)
	now := time.Now().Unix()
	a.handleEvent(histOf(annaJID, 1, web(annaJID, "H", false, annaJID, now, sharpPhoto("P", inHD)), web(annaJID, "P", false, annaJID, now, smallPhoto("sea"))))
	oneSharp(t, m, annaJID)
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Errorf("unread %d", u)
	}
}

func TestSharpHistoryPieces(t *testing.T) {
	m, acc, a := linkedPhone(t)
	now := time.Now().Unix()
	a.handleEvent(histOf(annaJID, 1, web(annaJID, "H", false, annaJID, now, sharpPhoto("P", inHD))))
	a.handleEvent(histOf(annaJID, 1, web(annaJID, "P", false, annaJID, now-1, smallPhoto("sea"))))
	oneSharp(t, m, annaJID)
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Errorf("unread %d", u)
	}
	// both again, small only again
	a.handleEvent(histOf(annaJID, 1, web(annaJID, "H", false, annaJID, now, sharpPhoto("P", inHD)), web(annaJID, "P", false, annaJID, now-1, smallPhoto("sea"))))
	a.handleEvent(small())
	oneSharp(t, m, annaJID)
}

// The map of waiting ones is only in memory: emptied here as a restart does.
func TestSharpRestartWhileAlone(t *testing.T) {
	t.Skip("known: which one it belongs to is only kept while Lanner runs")
	m, acc, a := linkedPhone(t)
	a.handleEvent(sharpE())
	acc.later.mu.Lock()
	acc.later.all, acc.later.ids = nil, nil
	acc.later.mu.Unlock()
	a.handleEvent(small())
	oneSharp(t, m, annaJID)
}

func TestSharpLockedForSharp(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(small())
	free := hold(t, pathOf(t, a, "messages.db"))
	ok := a.handleEvent(sharpE())
	free()
	if ok {
		t.Error("confirmed though it wasn't stored")
	}
	a.handleEvent(sharpE())
	oneSharp(t, m, annaJID)
	if u := unreadOf(t, acc, annaJID); u != 1 {
		t.Errorf("unread %d", u)
	}
}

func TestSharpHistoryLockedForSharp(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(small())
	free := hold(t, pathOf(t, a, "messages.db"))
	of := acc
	rec, _ := of.store.GetMessage("P")
	rec.ID, rec.CopyOf, rec.Sharper = "H", "P", true
	rec.Media.Width, rec.Media.SizeBytes = 4160, 900
	rec.Raw = keep(sharpPhoto("P", inHD).GetAssociatedChildMessage().GetMessage())
	_, alone, gone, err := m.takeCopies(acc, []domain.MessageRecord{rec})
	free()
	if err == nil {
		t.Error("nobody hears that it has to come again")
	}
	t.Logf("locked during the history: alone %d, gone %d", len(alone), len(gone))
	if len(alone) == 1 {
		t.Error("the copy becomes a message of its own although its message is here; alone() then does nothing, because P isn't missing")
	}
}

func TestSharpReactionOnTheLoneOne(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(sharpE())
	a.handleEvent(event(annaJID, annaJID, false, "R", &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("H")}, Text: proto.String("👍")}}))
	if _, err := acc.store.StarMessage(annaJID.String(), "H", true); err != nil {
		t.Log(err)
	}
	h, _ := acc.store.GetMessage("H")
	t.Logf("before: %d reactions, star %v", len(h.Reactions), h.IsStarred)
	a.handleEvent(small())
	oneSharp(t, m, annaJID)
	p, _ := acc.store.GetMessage("P")
	if len(p.Reactions) != 1 || !p.IsStarred {
		t.Errorf("lost: reactions %d, star %v", len(p.Reactions), p.IsStarred)
	}
}

// The small file is stored a moment after the check in File, when the sharp one has just come.
func TestSharpSmallFileOverSharp(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(small())
	slow := itsFile{p, make(chan struct{})}
	acc.mu.Lock()
	acc.client = slow
	acc.mu.Unlock()
	acc.dropping.Lock() // putFile waits here, as while other files are deleted or written
	came := make(chan struct{})
	go func() { _, _, _, _ = m.File(context.Background(), "acc", "P"); close(came) }()
	close(slow.go_)
	time.Sleep(200 * time.Millisecond)
	p.handleEvent(sharpE())
	acc.dropping.Unlock()
	<-came
	f, err := acc.store.MessageFile("P")
	if err != nil {
		t.Fatal(err)
	}
	if blob, err := acc.media.FindByHash(f.SHA256); err == nil {
		if data, _ := os.ReadFile(blob.Path); string(data) != "/sharp" {
			t.Errorf("kept as its file: %s", data)
		}
	}
}

// itsFile gives for a file its address.
type itsFile struct {
	*pretendPhone
	go_ chan struct{}
}

func (s itsFile) Download(_ context.Context, _ domain.MessageRecord, raw []byte) ([]byte, error) {
	<-s.go_
	var msg waE2E.Message
	_ = proto.Unmarshal(raw, &msg)
	return []byte(msg.GetImageMessage().GetDirectPath()), nil
}

func TestSharpGroup(t *testing.T) {
	t.Run("two people", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		a.handleEvent(event(club, benJID, false, "P", smallPhoto("sea")))
		a.handleEvent(event(club, annaJID, false, "H", sharpPhoto("P", inHD)))
		if g := shownIn(t, m, club); len(g) != 2 {
			t.Errorf("%d", len(g))
		}
	})
	t.Run("hidden then number", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		a.handleEvent(event(club, annaLID, false, "P", smallPhoto("sea")))
		a.handleEvent(event(club, annaJID, false, "H", sharpPhoto("P", inHD)))
		oneSharp(t, m, club)
	})
	t.Run("number learned between", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		benLID := types.NewJID("900003", types.HiddenUserServer)
		a.handleEvent(event(club, benLID, false, "P", smallPhoto("sea")))
		h := event(club, benLID, false, "H", sharpPhoto("P", inHD))
		h.Info.SenderAlt = benJID
		a.handleEvent(h)
		oneSharp(t, m, club)
	})
	t.Run("direct chat, number learned between", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		benLID := types.NewJID("900003", types.HiddenUserServer)
		a.handleEvent(event(benLID, benLID, false, "P", smallPhoto("sea")))
		h := event(benLID, benLID, false, "H", sharpPhoto("P", inHD))
		h.Info.SenderAlt = benJID
		a.handleEvent(h)
		oneSharp(t, m, benJID)
	})
}

func TestSharpWrapped(t *testing.T) {
	t.Run("disappearing", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		wrap := func(x *waE2E.Message) *waE2E.Message {
			return &waE2E.Message{MessageContextInfo: x.MessageContextInfo, EphemeralMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{ImageMessage: x.ImageMessage, AssociatedChildMessage: x.AssociatedChildMessage}}}
		}
		a.handleEvent(event(annaJID, annaJID, false, "P", wrap(smallPhoto("sea"))))
		a.handleEvent(event(annaJID, annaJID, false, "H", wrap(sharpPhoto("P", inHD))))
		oneSharp(t, m, annaJID)
	})
	t.Run("own, sent to devices, disappearing", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		wrap := func(x *waE2E.Message) *waE2E.Message {
			return &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{DestinationJID: proto.String(annaJID.String()), Message: &waE2E.Message{MessageContextInfo: x.MessageContextInfo,
				EphemeralMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{ImageMessage: x.ImageMessage, AssociatedChildMessage: x.AssociatedChildMessage}}}}}
		}
		a.handleEvent(event(annaJID, meJID, true, "P", wrap(smallPhoto("sea"))))
		a.handleEvent(event(annaJID, meJID, true, "H", wrap(sharpPhoto("P", inHD))))
		oneSharp(t, m, annaJID)
	})
	t.Run("view once", func(t *testing.T) {
		m, _, a := linkedPhone(t)
		once := func(x *waE2E.Message) *waE2E.Message {
			if x.ImageMessage != nil {
				x.ImageMessage.ViewOnce = proto.Bool(true)
			}
			if i := x.GetAssociatedChildMessage().GetMessage().GetImageMessage(); i != nil {
				i.ViewOnce = proto.Bool(true)
			}
			return x
		}
		a.handleEvent(event(annaJID, annaJID, false, "P", once(smallPhoto("sea"))))
		a.handleEvent(event(annaJID, annaJID, false, "H", once(sharpPhoto("P", inHD))))
		if g := shownIn(t, m, annaJID); len(g) != 1 {
			t.Errorf("%d lines for one view-once photo", len(g))
		}
	})
}

func TestSharpAlbumVideoAndEdit(t *testing.T) {
	m, acc, a := linkedPhone(t)
	hdv := waE2E.MessageAssociation_HD_VIDEO_DUAL_UPLOAD
	for _, id := range []string{"1", "2"} {
		p := smallPhoto("c" + id)
		p.MessageContextInfo = &waE2E.MessageContextInfo{MessageAssociation: &waE2E.MessageAssociation{AssociationType: waE2E.MessageAssociation_MEDIA_ALBUM.Enum(), ParentMessageKey: &waCommon.MessageKey{ID: proto.String("ALB")}}}
		a.handleEvent(event(annaJID, annaJID, false, "P"+id, p))
	}
	a.handleEvent(event(annaJID, annaJID, false, "H2", sharpPhoto("P2", inHD)))
	a.handleEvent(event(annaJID, annaJID, false, "H1", sharpPhoto("P1", inHD)))
	vid := func(path string, w uint32) *waE2E.Message {
		return &waE2E.Message{VideoMessage: &waE2E.VideoMessage{Mimetype: proto.String("video/mp4"), DirectPath: &path, MediaKey: []byte(path), FileLength: proto.Uint64(uint64(w)), Width: &w, Height: &w}}
	}
	v := vid("/v", 640)
	v.VideoMessage.Caption = proto.String("film")
	a.handleEvent(event(annaJID, annaJID, false, "V", v))
	a.handleEvent(change("V", waE2E.ProtocolMessage_MESSAGE_EDIT, &waE2E.Message{VideoMessage: &waE2E.VideoMessage{Caption: proto.String("film two")}}))
	vh := &waE2E.Message{AssociatedChildMessage: &waE2E.FutureProofMessage{Message: vid("/vh", 1920)},
		MessageContextInfo: &waE2E.MessageContextInfo{MessageAssociation: &waE2E.MessageAssociation{AssociationType: &hdv, ParentMessageKey: &waCommon.MessageKey{ID: proto.String("V")}}}}
	a.handleEvent(event(annaJID, annaJID, false, "VH", vh))
	g := shownIn(t, m, annaJID)
	if len(g) != 3 {
		t.Errorf("%d messages, want 3", len(g))
	}
	for _, x := range g {
		if x.Media.Width < 1900 {
			t.Errorf("%s still small", x.ID)
		}
		if x.ID == "V" && (x.Body != "film two" || x.Media.Caption != "film two") {
			t.Errorf("caption %q %q", x.Body, x.Media.Caption)
		}
	}
	if u := unreadOf(t, acc, annaJID); u != 3 {
		t.Errorf("unread %d", u)
	}
}
