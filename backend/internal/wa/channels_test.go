package wa

import (
	"context"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestChannels(t *testing.T) {
	m, acc, a := linkedPhone(t)
	ctx := context.Background()
	news := types.NewJID("120363000000000001", types.NewsletterServer)
	id := news.String()
	c := a.channel(&types.NewsletterMetadata{ID: news, ThreadMeta: types.NewsletterThreadMetadata{Name: types.NewsletterText{Text: "Bridge news"}, SubscriberCount: 1200,
		InviteCode: "0029VaAAAAAAAAAAAAAA", Preview: types.ProfilePictureInfo{DirectPath: "/v/t61/x.jpg"}}})
	if c.Name != "Bridge news" || c.AvatarURL == "" || c.Link != "https://whatsapp.com/channel/0029VaAAAAAAAAAAAAAA" {
		t.Fatalf("channel: %+v", c)
	}
	if err := acc.store.PutChannels([]domain.Channel{c}); err != nil {
		t.Fatal(err)
	}
	post := func(id string, server int, msg *waE2E.Message) {
		a.handleEvent(&events.Message{Message: msg, RawMessage: msg, Info: types.MessageInfo{ID: id, ServerID: types.MessageServerID(server), Timestamp: time.Now(),
			MessageSource: types.MessageSource{Chat: news, Sender: news}}})
	}
	list := func() domain.Channel {
		t.Helper()
		all, err := m.Channels(ctx, "acc")
		if err != nil || len(all) != 1 {
			t.Fatalf("channels: %+v %v", all, err)
		}
		return all[0]
	}
	post("P1", 101, says("The bridge is open"))
	if got := list(); got.Unread != 0 || got.Last == nil || got.Last.Body != "The bridge is open" || got.Last.SenderID != id {
		t.Fatalf("the first one isn't news: %+v", got)
	}
	post("P2", 102, says("The bridge is shut"))
	post("P3", 103, says("Open again"))
	post("P2", 102, says("The bridge is closed")) // edited
	if got := list(); got.Unread != 2 || got.Last.ID != "P3" {
		t.Fatalf("news: %+v", got)
	}
	// Never a chat, a notification or a count
	if chats, _, err := m.ListChats("acc", "all", "", 50); err != nil || len(chats) != 0 || acc.snapshot().UnreadTotal != 0 {
		t.Fatalf("a channel became a chat: %+v %v", chats, err)
	}
	if err := m.SeeChannel(ctx, "acc", id, []int{103}); err != nil || list().Unread != 0 {
		t.Fatalf("seen: %v %+v", err, list())
	}
	if err := acc.store.SetPostReaction("P3", "👍"); err != nil {
		t.Fatal(err)
	}
	if err := acc.store.PutPosts(id, []domain.ChannelPost{{MessageRecord: domain.MessageRecord{ID: "P3", Body: "Open again"}, ServerID: 103, Counts: map[string]int{"👍": 8}}}); err != nil {
		t.Fatal(err)
	}
	got, err := m.ChannelPosts(ctx, "acc", id, 0) // no connection: what is here
	if err != nil || len(got) != 3 || got[1].Body != "The bridge is closed" || got[2].MyReaction != "👍" || got[2].Counts["👍"] != 8 {
		t.Fatalf("posts: %+v %v", got, err)
	}
	if older, _ := acc.store.Posts(id, 102, 10); len(older) != 1 || older[0].ID != "P1" {
		t.Fatalf("older: %+v", older)
	}
	post("X", 104, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: &waCommon.MessageKey{ID: proto.String("P3")}}})
	if got := list(); got.Last.ID != "P2" {
		t.Fatalf("taken back: %+v", got.Last)
	}
	// A photo's file is found like a message's
	post("P5", 105, &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), DirectPath: proto.String("/x")}})
	if f, err := acc.store.MessageFile("P5"); err != nil || f.Mime != "image/jpeg" || len(f.Raw) == 0 {
		t.Fatalf("file: %+v %v", f, err)
	}
	if got, err := acc.message("P5"); err != nil || got.ChatID != id {
		t.Fatalf("a post's file is asked for by its message: %+v %v", got, err)
	}
	// Wrapped ones are read, unknown ones say so, and what is nothing to see stays out
	post("P6", 106, &waE2E.Message{NewsletterAdminProfileMessage: &waE2E.FutureProofMessage{Message: says("From an admin")}})
	post("P7", 107, &waE2E.Message{ProductMessage: &waE2E.ProductMessage{}})
	post("P8", 108, &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{}})
	all, err := acc.store.Posts(id, 0, 10)
	if n := len(all); err != nil || n < 2 || all[n-2].Body != "From an admin" || all[n-1].ID != "P7" || !strings.Contains(all[n-1].Body, "productMessage") {
		t.Fatalf("kinds: %+v %v", all, err)
	}
	// Not followed any more: its posts go
	if err := acc.store.PutChannels(nil); err != nil {
		t.Fatal(err)
	}
	m.dropPosts(acc, "")
	if left, _ := acc.store.Posts(id, 0, 10); len(left) != 0 {
		t.Fatalf("left: %+v", left)
	}
}

func TestChannelLinks(t *testing.T) {
	const code = "0029VaAAAAAAAAAAAAAA"
	for link, good := range map[string]bool{"https://whatsapp.com/channel/" + code: true, "www.whatsapp.com/channel/" + code + "/123?x": true,
		code: false, "https://whatsapp.com.evil.example/channel/" + code: false, "https://chat.whatsapp.com/" + code: false} {
		if got, err := channelCode(link); (err == nil) != good || (good && got != code) {
			t.Errorf("%q: %q %v", link, got, err)
		}
	}
}
