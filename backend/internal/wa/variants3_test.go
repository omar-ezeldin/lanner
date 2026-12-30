package wa

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

func TestE7WrongSender(t *testing.T) {
	m, _, a := linkedPhone(t)
	for _, k := range []waE2E.ProtocolMessage_Type{waE2E.ProtocolMessage_REVOKE, waE2E.ProtocolMessage_MESSAGE_EDIT} {
		a.handleEvent(event(club, benJID, false, "x"+k.String(), &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: k.Enum(), Key: &waCommon.MessageKey{ID: proto.String("A")}, EditedMessage: says("bad")}}))
	}
	a.handleEvent(event(club, annaLID, false, "A", says("mine")))
	if g := messages(t, m, club); g[0].Deleted || g[0].Body != "mine" {
		t.Fatalf("%+v", g[0])
	}
}
func TestE8LabelsReads(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(event(bobL, bobL, false, "B1", says("hi")))
	a.handleEvent(event(bobN, bobN, false, "B0", says("hi")))
	_ = acc.store.SaveDraft(bobL.String(), "half")
	_ = acc.store.ChangeExtra(bobL.String(), func(e *domain.ChatExtra) { e.Labels, e.MarkedUnread = []string{"x"}, true })
	_ = acc.store.KeepReads(bobL.String(), []store.Unread{{ID: "B1", SenderJID: bobL.String()}})
	e := event(bobL, bobL, false, "B2", says("hi"))
	e.Info.SenderAlt, e.Info.Timestamp = bobN, time.Now()
	a.handleEvent(e)
	c, _ := acc.store.GetChat(bobN.String())
	r, _ := acc.store.UnsentReads()
	if c.UnreadCount != 3 || c.DraftText != "half" || len(c.Labels) != 1 || !c.MarkedUnread || len(r[bobN.String()]) != 1 || acc.store.HasChat(bobL.String()) {
		t.Fatalf("%+v %v", c.ChatSummary, r)
	}
}
