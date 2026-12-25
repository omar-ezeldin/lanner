package wa

import (
	"context"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func TestNamesPeopleChoseThemselves(t *testing.T) {
	ctx := context.Background()
	_, acc, a := linkedPhone(t)
	title := func() string {
		c, _ := acc.store.GetChat(benJID.String())
		msg, _ := acc.store.GetMessage("B1")
		if c.Title != msg.SenderName {
			t.Errorf("%q in the list, %q in the chat", c.Title, msg.SenderName)
		}
		return c.Title
	}
	e := event(benJID, benJID, false, "B1", says("hi"))
	e.Info.PushName = "Benny"
	a.handleEvent(e)
	if got := title(); got != "~Benny" {
		t.Fatalf("not saved: %q", got)
	}
	_, _, _ = a.cli.Store.Contacts.PutPushName(ctx, benJID, "Benny")
	text := &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("ask @" + benJID.User),
		ContextInfo: &waE2E.ContextInfo{MentionedJID: []string{benJID.String()}}}}
	a.handleEvent(event(club, annaJID, false, "C1", text))
	if got, _ := acc.store.GetMessage("C1"); got.Body != "ask @Benny" || len(got.Mentions) != 1 || got.Mentions[0].Name != "Benny" {
		t.Errorf("%q %v", got.Body, got.Mentions)
	}
	// Saved on the phone now: also what was there before
	_ = a.cli.Store.Contacts.PutContactName(ctx, benJID, "Ben", "Ben Work")
	a.handlePeople(ctx, &events.PushName{JID: benJID})
	if got := title(); got != "Ben Work" {
		t.Errorf("saved: %q", got)
	}
	for in, want := range map[string]string{"": "", " ": "", "+1 555": "+1 555", "~x": "~x", "أحمد": "~أحمد"} {
		if got := chosen(in); got != want {
			t.Errorf("%q: %q", in, got)
		}
	}
}
