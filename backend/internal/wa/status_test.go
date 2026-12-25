package wa

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	libstore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestAStatusNeverReachesWhoIsHiddenFromIt(t *testing.T) {
	pn := func(n string) types.JID { return types.NewJID(n, types.DefaultUserServer) }
	lid := func(n string) types.JID { return types.NewJID(n, types.HiddenUserServer) }
	pairs := map[types.JID]types.JID{pn("1"): lid("91"), lid("91"): pn("1"), pn("2"): lid("92"), lid("92"): pn("2")}
	saved := types.ContactInfo{FullName: "Saved"}
	contacts := map[types.JID]types.ContactInfo{pn("1"): saved, pn("2"): saved, lid("93"): {PushName: "only seen"}}
	for name, c := range map[string]struct {
		kind types.StatusPrivacyType
		list []types.JID
		ok   bool
	}{
		"all contacts":                      {types.StatusPrivacyTypeContacts, nil, true},
		"hidden by the saved address":       {types.StatusPrivacyTypeBlacklist, []types.JID{pn("1")}, true},
		"hidden by the other address":       {types.StatusPrivacyTypeBlacklist, []types.JID{lid("91")}, false},
		"hidden and unknown":                {types.StatusPrivacyTypeBlacklist, []types.JID{lid("99")}, false},
		"hidden, seen, but not who that is": {types.StatusPrivacyTypeBlacklist, []types.JID{lid("93")}, false},
		"hidden from everybody":             {types.StatusPrivacyTypeBlacklist, []types.JID{pn("1"), pn("2")}, false},
		"only some":                         {types.StatusPrivacyTypeWhitelist, []types.JID{pn("1")}, true},
		"only nobody":                       {types.StatusPrivacyTypeWhitelist, nil, false},
		"a rule from tomorrow":              {"friends_of_friends", nil, false},
	} {
		err := mayPost(types.StatusPrivacy{Type: c.kind, List: c.list}, contacts, func(j types.JID) types.JID { return pairs[j] })
		if (err == nil) != c.ok {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestStatusesStayOutOfTheChats(t *testing.T) {
	ctx := context.Background()
	m, err := NewManager(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	acc, err := m.CreateAccount(AccountConfig{ID: "a", Label: "A"})
	if err != nil {
		t.Fatal(err)
	}
	var changed int
	stop := m.Subscribe(func(e domain.TransportEvent) {
		if e.Type == "status.changed" {
			changed++
		} else if e.Type == "message.created" || e.Type == "chat.updated" {
			t.Errorf("a status made a %s", e.Type)
		}
	})
	defer stop()
	a, err := NewWhatsmeowAdapter(ctx, acc.ID, t.TempDir(), m.CallbacksFor(acc.ID), ClientOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	a.cli.Store.Contacts, a.cli.Store.LIDs = &libstore.NoopStore{}, a.container.LIDMap
	from := types.NewJID("15550100", types.DefaultUserServer)
	say := func(id string, at time.Time, msg *waE2E.Message) {
		a.handleMessage(ctx, &events.Message{Info: types.MessageInfo{ID: id, Timestamp: at, PushName: "Nour",
			MessageSource: types.MessageSource{Chat: types.StatusBroadcastJID, Sender: from}}, Message: msg, RawMessage: msg})
	}
	now := time.Now()
	say("old", now.Add(-25*time.Hour), &waE2E.Message{Conversation: proto.String("too late")})
	say("two", now.Add(-time.Minute), &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), Caption: proto.String("The sea")}})
	say("one", now.Add(-time.Hour), &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("Hello"), BackgroundArgb: proto.Uint32(0xff1f6f54)}})
	say("one", now.Add(-time.Hour), &waE2E.Message{Conversation: proto.String("the same once more")})

	list := func() []domain.StatusPerson {
		t.Helper()
		l, err := m.Statuses(ctx, acc.ID)
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	l := list()
	if len(l) != 1 || l[0].Name != "~Nour" || len(l[0].Posts) != 2 || l[0].Posts[0].ID != "one" || l[0].Posts[0].Background != "#1f6f54" || l[0].Posts[1].Media == nil {
		t.Fatalf("got %+v", l)
	}
	if changed != 2 {
		t.Errorf("told %d times, want 2", changed)
	}
	if chats, _, _ := m.ListChats(acc.ID, domain.ChatFilterAll, "", 50); len(chats) != 0 {
		t.Errorf("a status became a chat: %+v", chats)
	}
	if err := m.SeeStatus(acc.ID, "one"); err != nil {
		t.Fatal(err)
	}
	if p := list()[0].Posts; !p[0].Seen || p[1].Seen {
		t.Error("seen is wrong")
	}
	say("gone", now, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: &waCommon.MessageKey{ID: proto.String("two")}}})
	if p := list()[0].Posts; len(p) != 1 || p[0].ID != "one" {
		t.Errorf("taken back, but still there: %+v", p)
	}
}
