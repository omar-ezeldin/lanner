package wa

import (
	"context"
	"testing"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestOnlyWhoMayChangesAMessage(t *testing.T) {
	m, _, a := linkedPhone(t)
	g := &types.GroupInfo{JID: club, AddressingMode: types.AddressingModeLID, GroupName: types.GroupName{Name: "Club"},
		Participants: []types.GroupParticipant{{JID: meLID, PhoneNumber: meJID}, {JID: annaLID, PhoneNumber: annaJID, IsAdmin: true}, {JID: benJID, PhoneNumber: benJID}}}
	a.callbacks.OnGroups([]domain.ChatDetails{a.group(context.Background(), g)}, true)
	change := func(from types.JID, kind waE2E.ProtocolMessage_Type, id string) {
		a.handleEvent(event(club, from, false, "X"+from.User+id+kind.String(), &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type: kind.Enum(), Key: &waCommon.MessageKey{ID: proto.String(id)}, EditedMessage: says("changed")}}))
	}
	a.handleEvent(event(club, annaLID, false, "A", says("by Anna")))
	a.handleEvent(event(club, benJID, false, "B", says("by Ben")))
	change(benJID, waE2E.ProtocolMessage_MESSAGE_EDIT, "A")
	change(benJID, waE2E.ProtocolMessage_REVOKE, "A")
	change(annaLID, waE2E.ProtocolMessage_MESSAGE_EDIT, "B") // not even an admin
	if got := messages(t, m, club); got[0].Body != "by Anna" || got[0].Deleted || got[1].Body != "by Ben" {
		t.Fatalf("changed by somebody else: %+v", got)
	}
	change(annaLID, waE2E.ProtocolMessage_REVOKE, "B") // an admin takes it back
	change(annaJID, waE2E.ProtocolMessage_MESSAGE_EDIT, "A")
	if got := messages(t, m, club); got[0].Body != "changed" || !got[1].Deleted {
		t.Fatalf("not changed by who may: %+v", got)
	}
}

func TestDeletedWhileItUploads(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(event(annaJID, annaJID, false, "M1", says("one")))
	msg := domain.MessageRecord{ID: "UP", ChatID: annaJID.String(), AccountID: "acc", SenderID: "me", FromMe: true, Kind: domain.MessageKindText,
		Body: "big", Status: domain.MessageStatusSending, CreatedAt: nowISO()}
	if err := acc.store.UpsertMessage(msg); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	job, over := m.startSending("acc", "UP", cancel)
	defer over()
	// There is no connection: it would fail if WhatsApp were asked to take back what it never had
	if _, err := m.DeleteMessage(context.Background(), "acc", annaJID.String(), "UP", "everyone"); err != nil {
		t.Fatal(err)
	}
	if ctx.Err() == nil || job.leave() {
		t.Fatal("still on its way")
	}
	msg.Status = domain.MessageStatusSent
	if err := acc.store.UpsertMessage(msg); err != nil {
		t.Fatal(err)
	}
	if got, _ := acc.store.GetMessage("UP"); !got.Deleted || got.Body != "" {
		t.Fatalf("it came back: %+v", got)
	}
}

func TestOnceItLeftOnlyWhatsAppTakesItBack(t *testing.T) {
	m, _, _ := linkedPhone(t)
	ctx, cancel := context.WithCancel(context.Background())
	job, over := m.startSending("acc", "OUT", cancel)
	if !job.leave() {
		t.Fatal("didn't leave")
	}
	soon, stop := context.WithCancel(context.Background())
	stop()
	if m.stopSending(soon, "acc", "OUT") || ctx.Err() != nil {
		t.Fatal("stopped what has left")
	}
	over()
	if m.stopSending(context.Background(), "acc", "OUT") {
		t.Fatal("still known")
	}
}
