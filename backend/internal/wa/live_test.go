package wa

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

var (
	meJID   = types.NewJID("15550000001", types.DefaultUserServer)
	meLID   = types.NewJID("900001", types.HiddenUserServer)
	annaJID = types.NewJID("15550000002", types.DefaultUserServer)
	annaLID = types.NewJID("900002", types.HiddenUserServer)
	benJID  = types.NewJID("15550000003", types.DefaultUserServer)
	club    = types.NewJID("120363000000000001", types.GroupServer)
)

// linkedPhone is a manager with one linked phone that isn't connected to anything.
func linkedPhone(t *testing.T) (*Manager, *managedAccount, *WhatsmeowAdapter) {
	t.Helper()
	var m *Manager
	// As the engine does it
	options := ClientOptions{Quiet: func() bool { return m == nil || m.Quiet() },
		Hidden: func() bool { return m == nil || m.Hidden() }, Looking: func() bool { return m != nil && m.Looking() }}
	m, err := NewManager(t.TempDir(), WithClientFactory(NewWhatsmeowClientFactory(options)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = m.Close() })
	if _, err := m.CreateAccount(AccountConfig{ID: "acc", Label: "Me", DisplayName: "Me", PhoneNumber: "+15550000001"}); err != nil {
		t.Fatal(err)
	}
	cli, err := m.EnsureAccountClient(context.Background(), "acc")
	if err != nil {
		t.Fatal(err)
	}
	a := cli.(*WhatsmeowAdapter)
	id := meJID
	id.Device = 7
	a.cli.Store.ID, a.cli.Store.LID, a.cli.Store.PushName = &id, meLID, "Me"
	a.cli.Store.Account = &waAdv.ADVSignedDeviceIdentity{Details: []byte{1}, AccountSignatureKey: make([]byte, 32),
		AccountSignature: make([]byte, 64), DeviceSignature: make([]byte, 64)}
	if err := a.cli.Store.Save(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := a.cli.Store.LIDs.PutLIDMapping(context.Background(), annaLID, annaJID); err != nil {
		t.Fatal(err)
	}
	a.noteMisses() // as after linking
	acc, _ := m.getAccount("acc")
	return m, acc, a
}

func web(chat types.JID, id string, mine bool, from types.JID, at int64, msg *waE2E.Message) *waHistorySync.HistorySyncMsg {
	key := &waCommon.MessageKey{RemoteJID: proto.String(chat.String()), ID: &id, FromMe: &mine}
	w := &waWeb.WebMessageInfo{Key: key, MessageTimestamp: proto.Uint64(uint64(at)), Message: msg}
	if chat.Server == types.GroupServer && !mine {
		key.Participant = proto.String(from.String())
		w.Participant = key.Participant
	}
	return &waHistorySync.HistorySyncMsg{Message: w}
}

func says(s string) *waE2E.Message { return &waE2E.Message{Conversation: &s} }

func event(chat, from types.JID, mine bool, id string, msg *waE2E.Message) *events.Message {
	return &events.Message{Info: types.MessageInfo{
		MessageSource: types.MessageSource{Chat: chat, Sender: from, IsFromMe: mine, IsGroup: chat.Server == types.GroupServer},
		ID:            id, Timestamp: time.Now(), PushName: "Somebody",
	}, Message: msg, RawMessage: msg}
}

func messages(t *testing.T, m *Manager, chat types.JID) []domain.MessageRecord {
	t.Helper()
	items, _, _, err := m.ListMessages("acc", chat.String(), "", "", 50)
	if err != nil {
		t.Fatal(err)
	}
	return items
}

func TestOldChatsComeIn(t *testing.T) {
	m, acc, a := linkedPhone(t)
	now := time.Now().Unix() - 1000
	status := waWeb.WebMessageInfo_READ
	mine := web(annaLID, "A2", true, meJID, now+1, says("hello back"))
	mine.Message.Status = &status
	mine.Message.Reactions = []*waWeb.Reaction{{Key: &waCommon.MessageKey{FromMe: proto.Bool(false)}, Text: proto.String("👍"), SenderTimestampMS: proto.Int64(now * 1000)}}
	photo := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: proto.String("look"), Mimetype: proto.String("image/jpeg"),
		FileLength: proto.Uint64(5), Width: proto.Uint32(4), Height: proto.Uint32(3), JPEGThumbnail: []byte{1, 2, 3}, FileSHA256: []byte{9}}}
	a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_INITIAL_BOOTSTRAP.Enum(), Progress: proto.Uint32(40),
		Conversations: []*waHistorySync.Conversation{
			{ID: proto.String(annaLID.String()), PnJID: proto.String(annaJID.String()), DisplayName: proto.String("Anna"), UnreadCount: proto.Uint32(1),
				Messages: []*waHistorySync.HistorySyncMsg{web(annaLID, "A3", false, annaLID, now+2, photo), mine, web(annaLID, "A1", false, annaLID, now, says("hi"))}},
			{ID: proto.String(club.String()), Name: proto.String("Club"),
				Messages: []*waHistorySync.HistorySyncMsg{web(club, "C1", false, annaLID, now, says("in the club"))}},
			{ID: proto.String("status@broadcast"), Messages: []*waHistorySync.HistorySyncMsg{web(types.StatusBroadcastJID, "S1", false, annaLID, now, says("no"))}},
		},
	}})

	chats, _, err := m.ListChats("acc", domain.ChatFilterAll, "", 50)
	if err != nil || len(chats) != 2 {
		t.Fatalf("chats: %+v %v", chats, err)
	}
	if p := acc.snapshot().SyncProgress; p == nil || *p != 40 {
		t.Fatalf("progress %v", p)
	}
	got := messages(t, m, annaJID)
	if len(got) != 3 || got[0].ID != "A1" || got[2].ID != "A3" {
		t.Fatalf("messages: %+v", got)
	}
	if got[0].Status != domain.MessageStatusRead || got[2].Status != domain.MessageStatusDelivered {
		t.Fatalf("read state: %s %s", got[0].Status, got[2].Status)
	}
	if !got[1].FromMe || got[1].Status != domain.MessageStatusRead || len(got[1].Reactions) != 1 || got[1].Reactions[0].SenderID != annaJID.String() {
		t.Fatalf("own one: %+v", got[1])
	}
	if f := got[2].Media; f == nil || f.PreviewURL == "" || f.FullURL != "/api/file?accountId=acc&messageId=A3" || got[2].Body != "look" {
		t.Fatalf("photo: %+v", got[2].Media)
	}
	if c := messages(t, m, club); len(c) != 1 || c[0].SenderID != annaJID.String() {
		t.Fatalf("group: %+v", c)
	}
	// The same once more must not change or double anything
	a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(100),
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(annaJID.String()), Messages: []*waHistorySync.HistorySyncMsg{web(annaJID, "A1", false, annaJID, now, says("hi"))}}}}})
	if got := messages(t, m, annaJID); len(got) != 3 {
		t.Fatalf("doubled: %d", len(got))
	}
}

func TestLiveMessages(t *testing.T) {
	m, _, a := linkedPhone(t)
	unread := func() int {
		d, err := m.GetChat("acc", annaJID.String())
		if err != nil {
			t.Fatal(err)
		}
		return d.UnreadCount
	}
	a.handleEvent(event(annaLID, annaLID, false, "M1", says("one")))
	a.handleEvent(event(annaLID, annaLID, false, "M1", says("one"))) // sent again by the server
	a.handleEvent(event(annaJID, annaJID, false, "M2", says("مرحبا")))
	if got := messages(t, m, annaJID); len(got) != 2 || got[1].Dir != domain.TextDirectionRTL || unread() != 2 {
		t.Fatalf("got %+v, unread %d", got, unread())
	}
	// An answer from the phone: read there
	a.handleEvent(event(annaLID, meLID, true, "M3", &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("two"),
		ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String("GONE"), Participant: proto.String(annaLID.String()), QuotedMessage: says("before Lanner")}}}))
	got := messages(t, m, annaJID)
	if unread() != 0 || got[2].Quoted == nil || got[2].Quoted.Body != "before Lanner" || got[2].Quoted.SenderID != annaJID.String() {
		t.Fatalf("answer: unread %d, %+v", unread(), got[2].Quoted)
	}
	key := &waCommon.MessageKey{ID: proto.String("M3")}
	react := func(emoji string) {
		a.handleEvent(event(annaLID, annaLID, false, "R"+emoji, &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: key, Text: &emoji}}))
	}
	react("❤️")
	react("😂")
	if got = messages(t, m, annaJID); len(got[2].Reactions) != 1 || got[2].Reactions[0].Emoji != "😂" {
		t.Fatalf("one reaction a person: %+v", got[2].Reactions)
	}
	react("")
	a.handleEvent(&events.Receipt{MessageSource: types.MessageSource{Chat: annaLID, Sender: annaLID}, MessageIDs: []string{"M3"}, Timestamp: time.Now(), Type: types.ReceiptTypeRead})
	if got = messages(t, m, annaJID); len(got[2].Reactions) != 0 || got[2].Status != domain.MessageStatusRead {
		t.Fatalf("after: %+v", got[2])
	}
	info, err := m.MessageInfo("acc", annaJID.String(), "M3")
	if raw, _ := json.Marshal(info); err != nil || len(raw) < 10 {
		t.Fatalf("info: %s %v", raw, err)
	}
	a.handleEvent(event(annaLID, annaLID, false, "E1", &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("M1")}, EditedMessage: says("one!")}}))
	a.handleEvent(event(annaLID, annaLID, false, "D1", &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: &waCommon.MessageKey{ID: proto.String("M2")}}}))
	if got = messages(t, m, annaJID); got[0].Body != "one!" || got[0].EditedAt == "" || !got[1].Deleted {
		t.Fatalf("edit and delete: %+v", got[:2])
	}
}

func TestMentionsAndGroups(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(event(club, benJID, false, "G1", &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("ask @900002"),
		ContextInfo: &waE2E.ContextInfo{MentionedJID: []string{annaLID.String()}}}}))
	got := messages(t, m, club)
	if len(got) != 1 || got[0].Body != "ask @+15550000002" || got[0].Mentions[0].ID != annaJID.String() {
		t.Fatalf("mention: %+v", got)
	}
	g := &types.GroupInfo{JID: club, AddressingMode: types.AddressingModeLID, GroupName: types.GroupName{Name: "Club"},
		GroupAnnounce: types.GroupAnnounce{IsAnnounce: true},
		Participants:  []types.GroupParticipant{{JID: meLID, PhoneNumber: meJID}, {JID: annaLID, PhoneNumber: annaJID, IsAdmin: true}}}
	a.callbacks.OnGroups([]domain.ChatDetails{a.group(context.Background(), g)}, true)
	d, err := m.GetChat("acc", club.String())
	if err != nil || d.Title != "Club" || !d.AdminsOnly || len(d.Participants) != 2 || d.Participants[1].ID != "me" {
		t.Fatalf("group: %+v %v", d, err)
	}
	// What is written goes out the same way round
	body, ci := a.context(context.Background(), club, domain.SendMessageInput{ChatID: club.String(), Body: "yes @Anna",
		Mentions: []domain.Mention{{ID: annaJID.String(), Name: "Anna"}}})
	if body != "yes @900002" || ci.MentionedJID[0] != annaLID.String() {
		t.Fatalf("out: %q %v", body, ci)
	}
	// Between two people too: each side sees its own name for them
	body, ci = a.context(context.Background(), annaJID, domain.SendMessageInput{ChatID: annaJID.String(), Body: "@Anna and @Me",
		Mentions: []domain.Mention{{ID: annaJID.String(), Name: "Anna"}, {ID: "me", Name: "Me"}, {ID: "all", Name: "all"}}})
	if body != "@15550000002 and @"+meJID.User || len(ci.MentionedJID) != 2 || ci.NonJIDMentions != nil {
		t.Fatalf("out, two people: %q %v", body, ci)
	}
	p, err := a.Person(context.Background(), annaJID.String())
	if err != nil || p.PhoneNumber != "+15550000002" || p.IsMe {
		t.Fatalf("person: %+v %v", p, err)
	}
	with := func() int { g, _ := acc.store.GroupsWith(annaJID.String()); return len(g) }
	if with() != 1 {
		t.Fatal("the group both are in is missing")
	}
	if p, err = a.Person(context.Background(), "me"); err != nil || !p.IsMe {
		t.Fatalf("me: %+v %v", p, err)
	}
	if _, err = a.Person(context.Background(), club.String()); err == nil {
		t.Fatal("a group is no person")
	}
	a.callbacks.OnGroups(nil, true)
	if with() != 0 {
		t.Fatal("a group that was left is still in common")
	}
	if d, _ = m.GetChat("acc", club.String()); !d.HasLeft {
		t.Fatal("still in a group the phone doesn't have")
	}
	m.settle(acc)
}

func TestNothingLeavesByMistake(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.handleEvent(event(annaJID, annaJID, false, "M1", says("one")))
	if _, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: "x"}); err == nil {
		t.Fatal("sent without a connection")
	}
	if got := messages(t, m, annaJID); len(got) != 1 {
		t.Fatalf("a message that wasn't sent is shown: %+v", got)
	}
	a.options.SelfOnly = true
	a.connected.Store(true)
	if a.isMe(annaJID) || !a.isMe(meJID) || !a.isMe(meLID) {
		t.Fatal("who am I?")
	}
	if !m.Quiet() || a.MarkRead(context.Background(), annaJID.String(), nil) != nil {
		t.Fatal("not quiet")
	}
}

func TestLinkingLeavesNothingBehind(t *testing.T) {
	made := &fakeClient{}
	dir := t.TempDir()
	m, err := NewManager(dir, WithClientFactory(func(_ context.Context, _, _ string, c ClientCallbacks) (AccountClient, error) { return made, nil }))
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	if _, err := m.StartLink("", "012"); err == nil {
		t.Fatal("took a number without its country")
	}
	if _, err := m.StartLink("", ""); err != nil {
		t.Fatal(err)
	}
	id := m.link.accountID
	if len(m.ListAccounts()) != 0 {
		t.Fatal("there before the phone said yes")
	}
	m.paired(id, "+15550000001")
	if got := m.ListAccounts(); len(got) != 1 || got[0].PhoneNumber != "+15550000001" || m.Link().Phase != domain.LinkDone {
		t.Fatalf("after: %+v %+v", got, m.Link())
	}
	m.StopLink()
	if len(m.ListAccounts()) != 1 {
		t.Fatal("closing the window took the account away")
	}
	if _, err := m.StartLink("", ""); err != nil {
		t.Fatal(err)
	}
	m.StopLink()
	for range 100 {
		if e, _ := os.ReadDir(dir + "/accounts"); len(e) == 1 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("an attempt that was given up is still on the disk")
}

func TestLastMessageDespiteLaterActivity(t *testing.T) {
	m, acc, a := linkedPhone(t)
	now := time.Now().Unix() - 1000
	piece := func(later int64, msgs ...*waHistorySync.HistorySyncMsg) {
		a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_RECENT.Enum(),
			Conversations: []*waHistorySync.Conversation{{ID: proto.String(club.String()), Name: proto.String("Club"),
				ConversationTimestamp: proto.Uint64(uint64(later)), Messages: msgs}}}})
	}
	piece(now + 500)
	piece(now+500, web(club, "C2", false, annaLID, now+2, says("two")), web(club, "C1", false, annaLID, now, says("one")))
	piece(now+500, web(club, "C0", false, annaLID, now-9, says("zero")))
	last := func() string {
		d, err := m.GetChat("acc", club.String())
		if err != nil || d.LastMessage == nil {
			t.Fatalf("no last message: %v", err)
		}
		return d.LastMessage.ID
	}
	if last() != "C2" {
		t.Fatalf("last is %s", last())
	}
	if err := acc.store.Clear(club.String()); err != nil {
		t.Fatal(err)
	}
	piece(now+500, web(club, "C3", false, annaLID, now+3, says("three")))
	if last() != "C3" {
		t.Fatalf("after clearing: %s", last())
	}
}

func TestOwnChatIsAlwaysRead(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(event(meJID, meJID, true, "S1", says("to me")))
	a.handleEvent(event(meLID, meLID, true, "S2", says("to me too")))
	a.handleEvent(event(annaJID, meJID, true, "S3", says("to Anna")))
	got := messages(t, m, meJID)
	if len(got) != 2 || got[0].Status != domain.MessageStatusRead || got[1].Status != domain.MessageStatusRead {
		t.Fatalf("own chat: %+v", got)
	}
	// Stored by an earlier version
	old := got[0]
	old.Status = domain.MessageStatusSent
	if err := acc.store.UpsertMessage(old); err != nil {
		t.Fatal(err)
	}
	if err := acc.store.Mend(); err != nil {
		t.Fatal(err)
	}
	if got = messages(t, m, meJID); got[0].Status != domain.MessageStatusRead {
		t.Fatalf("not mended: %s", got[0].Status)
	}
	if got = messages(t, m, annaJID); got[0].Status != domain.MessageStatusSent {
		t.Fatalf("somebody else's: %s", got[0].Status)
	}
}

func TestWrongFileIsExplained(t *testing.T) {
	var said *domain.TransportError
	if err := fileError(fmt.Errorf("x: %w", whatsmeow.ErrInvalidMediaEncSHA256)); !errors.As(err, &said) || said.Code != domain.ErrCodeNotFound {
		t.Fatalf("%v", err)
	}
	if fileError(nil) != nil || !errors.Is(fileError(whatsmeow.ErrMediaDownloadFailedWith410), whatsmeow.ErrMediaDownloadFailedWith410) {
		t.Fatal("the others stay as they are")
	}
}

// Without the limit of a test build, quiet mode alone has to keep others from noticing.
// This phone has no connection, so an attempt to tell somebody shows as an error.
func TestQuietAloneTellsNobody(t *testing.T) {
	m, _, a := linkedPhone(t)
	a.connected.Store(true)
	ctx, unread := context.Background(), []store.Unread{{ID: "M1", SenderJID: annaLID.String()}}
	tries := map[string]func() error{
		"read":          func() error { return a.MarkRead(ctx, annaJID.String(), unread) },
		"read in group": func() error { return a.MarkRead(ctx, club.String(), unread) },
		"typing":        func() error { return a.SendPresence(ctx, annaJID.String(), domain.OutboundPresenceComposing) },
		"recording":     func() error { return a.SendPresence(ctx, annaJID.String(), domain.OutboundPresenceRecording) },
	}
	if a.options.SelfOnly || !m.Quiet() || !a.options.Quiet() {
		t.Fatal("quiet has to be on by itself")
	}
	for what, try := range tries {
		if err := try(); err != nil {
			t.Errorf("quiet, but told about %s: %v", what, err)
		}
	}
	if m.SetQuiet(false) != nil || tries["typing"]() != nil || tries["read"]() == nil {
		t.Error("showing what is read must not show the typing")
	}
	if m.SetHidden(false) != nil || m.Hidden() || m.Quiet() {
		t.Fatal("not switched off")
	}
	for what, try := range tries {
		if try() == nil {
			t.Errorf("not quiet, but %s wasn't tried: this test proves nothing", what)
		}
	}
}

func TestSettingsFromBefore(t *testing.T) {
	for text, want := range map[string][2]bool{
		"": {true, true}, `{"quiet":false}`: {false, false}, `{"quiet":true}`: {true, true}, `{"quiet":true,"hidden":false}`: {true, false},
	} {
		dir := t.TempDir()
		if text != "" {
			if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(text), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		m, err := NewManager(dir)
		if err != nil {
			t.Fatal(err)
		}
		if got := [2]bool{m.Quiet(), m.Hidden()}; got != want {
			t.Errorf("%q: %v, not %v", text, got, want)
		}
		_ = m.Close()
	}
}

func TestTheNameComesWithTheFirstLoad(t *testing.T) {
	_, acc, a := linkedPhone(t)
	acc.mu.Lock()
	acc.summary.DisplayName, acc.summary.Label = "+15550000001", "+15550000001"
	acc.mu.Unlock()
	a.cli.Store.PushName = "Karim"
	a.handleEvent(&events.AppStateSyncComplete{})
	if s := acc.snapshot(); s.DisplayName != "Karim" || s.Label != "Karim" {
		t.Fatalf("still called %q, %q", s.DisplayName, s.Label)
	}
}

func TestCommunityPictureIsAskedForAsOne(t *testing.T) {
	_, _, a := linkedPhone(t)
	c := a.community(&types.GroupInfo{JID: club, GroupName: types.GroupName{Name: "Club"}})
	if !strings.Contains(c.AvatarURL, "community%3A"+club.User) || c.ID != club.String() {
		t.Fatalf("%+v", c)
	}
}

func TestUsernameInsteadOfANumber(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_INITIAL_BOOTSTRAP.Enum(), Progress: proto.Uint32(100),
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(benJID.String()),
			Messages: []*waHistorySync.HistorySyncMsg{web(benJID, "B1", false, benJID, time.Now().Unix(), says("hi"))}}},
	}})
	if ids, err := acc.store.Nameless(); err != nil || len(ids) != 1 {
		t.Fatalf("%v %v", ids, err)
	}
	a.usernames.put(benJID, "@ben.k")
	m.meet(acc)
	if c, err := m.GetChat("acc", benJID.String()); err != nil || c.Title != "@ben.k" {
		t.Fatalf("%q %v", c.Title, err)
	}
	if got := usernameIn(waBinary.Node{Tag: "user", Content: []waBinary.Node{{Tag: "username", Content: []byte("x")}}}); got != "x" {
		t.Fatal(got)
	}
}

func webpBy(name, owner string) []byte {
	part := []byte("II*\x00{\"sticker-pack-name\":\"" + name + "\",\"sticker-pack-publisher\":\"" + owner + "\"}")
	if len(part)%2 == 1 {
		part = append(part, 0)
	}
	body := append([]byte("WEBPVP8 \x02\x00\x00\x00abEXIF"), byte(len(part)), 0, 0, 0)
	body = append(body, part...)
	return append([]byte{'R', 'I', 'F', 'F', byte(len(body)), 0, 0, 0}, body...)
}

func TestStickers(t *testing.T) {
	m, acc, a := linkedPhone(t)
	ctx := context.Background()
	if name, owner := stickerPack(webpBy("Cats", "Ben")); name != "Cats" || owner != "Ben" {
		t.Fatal(name, owner)
	}
	for _, bad := range [][]byte{nil, []byte("RIFF"), []byte("RIFF\x00\x00\x00\x00WEBPEXIF\xff\xff\xff\xff{}")} {
		if name, _ := stickerPack(bad); name != "" {
			t.Fatal(name)
		}
	}
	one := func(id string, mine bool, enc, sha byte, at int64) *waHistorySync.HistorySyncMsg {
		return web(benJID, id, mine, benJID, at, &waE2E.Message{StickerMessage: &waE2E.StickerMessage{Mimetype: proto.String("image/webp"),
			FileEncSHA256: bytes.Repeat([]byte{enc}, 32), FileSHA256: bytes.Repeat([]byte{sha}, 32), DirectPath: proto.String("/x"), MediaKey: []byte{1}}})
	}
	now := time.Now().Unix()
	a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_INITIAL_BOOTSTRAP.Enum(), Progress: proto.Uint32(100),
		RecentStickers: []*waHistorySync.StickerMetadata{{FileEncSHA256: bytes.Repeat([]byte{9}, 32), FileSHA256: bytes.Repeat([]byte{19}, 32), LastStickerSentTS: proto.Int64(now - 50)}},
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(benJID.String()), Messages: []*waHistorySync.HistorySyncMsg{
			one("S1", false, 1, 11, now-30), one("S2", true, 2, 12, now-20), one("S3", false, 3, 12, now-10)}}},
	}})
	a.handleEvent(&events.AppState{Index: []string{"favoriteSticker", "x"}, SyncActionValue: &waSyncAction.SyncActionValue{Timestamp: proto.Int64(now * 1000),
		StickerAction: &waSyncAction.StickerAction{FileEncSHA256: bytes.Repeat([]byte{7}, 32), IsFavorite: proto.Bool(true)}}})
	list, err := m.Stickers("acc")
	if err != nil || len(list) != 4 || !list[0].Favorite || list[1].UsedAt == "" || list[2].ID != "S3" || list[2].UsedAt == "" || list[3].ID != "S1" || list[3].UsedAt != "" {
		t.Fatalf("%+v %v", list, err)
	}

	// One that came in a chat is kept, and stays when its message goes
	blob, err := acc.media.PutBytes(webpBy("Cats", "Ben"), "image/webp", "")
	if err != nil || acc.store.SetFile("S1", blob.SHA256) != nil {
		t.Fatal(err)
	}
	if _, err := m.SetStickerFavorite(ctx, "acc", "S1", true); err != nil {
		t.Fatal(err)
	}
	if info, err := m.StickerInfo(ctx, "acc", "S1"); err != nil || info != (domain.StickerInfo{Name: "Cats", Owner: "Ben", Favorite: true}) {
		t.Fatalf("%+v %v", info, err)
	}
	list, _ = m.Stickers("acc")
	key := ""
	for _, c := range list {
		if c.Favorite && c.ID == strings.Repeat("01", 32) {
			key = c.ID
		}
	}
	acc.shelf = shelf{} // as after a restart
	if path, err := m.StickerFile(ctx, "acc", key); err != nil || path != acc.stickerPath(key) || len(list) != 4 {
		t.Fatalf("%q %d %v", path, len(list), err)
	}
	if _, err := m.StickerFile(ctx, "acc", "../../settings"); err == nil {
		t.Fatal("a path was taken")
	}
	if _, err := m.SetStickerFavorite(ctx, "acc", key, false); err != nil {
		t.Fatal(err)
	}
	if info, _ := m.StickerInfo(ctx, "acc", "S1"); info.Favorite {
		t.Fatal("still a favorite")
	}
}

func TestNamesFromEveryPlace(t *testing.T) {
	m, acc, a := linkedPhone(t)
	hidden, saved := types.NewJID("990001", types.HiddenUserServer), types.NewJID("15550000077", types.DefaultUserServer)
	said := web(benJID, "B1", false, benJID, time.Now().Unix(), says("hi"))
	said.Message.PushName = proto.String("Benny")
	a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_INITIAL_BOOTSTRAP.Enum(), Progress: proto.Uint32(100),
		InlineContacts: []*waHistorySync.InlineContact{{PnJID: proto.String(saved.String()), FullName: proto.String("Sara Test")}},
		Conversations: []*waHistorySync.Conversation{
			{ID: proto.String(benJID.String()), Messages: []*waHistorySync.HistorySyncMsg{said}},
			{ID: proto.String(saved.String()), Messages: []*waHistorySync.HistorySyncMsg{web(saved, "C1", false, saved, time.Now().Unix(), says("yo"))}},
			{ID: proto.String(hidden.String()), Messages: []*waHistorySync.HistorySyncMsg{web(hidden, "D1", false, hidden, time.Now().Unix(), says("hey"))}}},
	}})
	a.handleEvent(&events.AppState{Index: []string{"lid_contact", hidden.String()}, SyncActionValue: &waSyncAction.SyncActionValue{
		LidContactAction: &waSyncAction.LidContactAction{FullName: proto.String("Mona Test")}}})
	m.meet(acc)
	for jid, want := range map[types.JID]string{benJID: "~Benny", saved: "Sara Test", hidden: "Mona Test"} {
		if c, err := m.GetChat("acc", jid.String()); err != nil || c.Title != want {
			t.Errorf("%q instead of %q %v", c.Title, want, err)
		}
	}
}

// sender notes what would go to WhatsApp.
type sender struct {
	Phone
	err    error
	ids    chan string
	online chan bool
}

func (s *sender) IsConnected() bool { return true }
func (s *sender) SendMessage(_ context.Context, in domain.SendMessageInput, id string) (SendReceipt, error) {
	s.ids <- id + " " + in.Body
	return SendReceipt{MessageID: id, Timestamp: time.Now(), SenderJID: meJID.String()}, s.err
}
func (s *sender) ShowOnline(context.Context) { s.online <- true }

// What is written shows at once, keeps the id the window gave it, and can be tried again.
func TestSendingDoesNotWait(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(event(annaJID, annaJID, false, "M1", says("one")))
	p := &sender{Phone: a, err: errOffline, ids: make(chan string), online: make(chan bool, 4)}
	acc.client = p
	const id = "3EB0AABBCCDDEEFF001122"
	// Nobody takes it from the channel yet: the answer comes all the same
	msg, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: "x", ClientTempID: id})
	if err != nil || msg.ID != id || msg.Status != domain.MessageStatusSending {
		t.Fatalf("%+v %v", msg, err)
	}
	status := func(want domain.MessageStatus) {
		t.Helper()
		for range 200 {
			if got, _ := acc.store.GetMessage(id); got.Status == want {
				return
			}
			time.Sleep(5 * time.Millisecond)
		}
		t.Fatal("never became", want)
	}
	if got := <-p.ids; got != id+" x" {
		t.Fatal(got)
	}
	status(domain.MessageStatusFailed)
	p.err = nil
	if _, err := m.Resend(context.Background(), "acc", annaJID.String(), id); err != nil {
		t.Fatal(err)
	}
	if got := <-p.ids; got != id+" x" {
		t.Fatal("tried again as another message:", got)
	}
	status(domain.MessageStatusSent)
	if _, err := m.Resend(context.Background(), "acc", annaJID.String(), id); err == nil {
		t.Fatal("sent twice")
	}
	// An id that isn't one, or is taken, isn't used
	go func() { <-p.ids }()
	if msg, err = m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: "y", ClientTempID: id}); err != nil || msg.ID == id {
		t.Fatal(msg.ID, err)
	}
}

// Typing goes where messages go, and only somebody online is seen typing.
func TestTypingArrives(t *testing.T) {
	m, acc, a := linkedPhone(t)
	ctx := context.Background()
	if got := a.reach(ctx, annaJID); got != annaLID {
		t.Error("to", got)
	}
	other := types.NewJID("15550009999", types.DefaultUserServer)
	group := types.NewJID("123", types.GroupServer)
	if a.reach(ctx, other) != other || a.reach(ctx, group) != group {
		t.Error("changed what has no other address")
	}
	a.handleEvent(event(annaJID, annaJID, false, "M1", says("one")))
	p := &sender{Phone: a, online: make(chan bool, 4)}
	acc.client = p
	for _, state := range []domain.OutboundPresenceState{domain.OutboundPresencePaused, domain.OutboundPresenceComposing, domain.OutboundPresenceComposing} {
		if err := m.SendPresence(ctx, "acc", annaJID.String(), state); err != nil {
			t.Fatal(err)
		}
	}
	if len(p.online) != 1 || !m.Looking() {
		t.Error("online said", len(p.online), "times")
	}
}

// The chat list tells about a reaction to what I wrote, until something newer comes or it is taken back.
func TestReactionInTheList(t *testing.T) {
	m, acc, a := linkedPhone(t)
	ago := func(d time.Duration) string { return domain.FormatTimestamp(time.Now().Add(-d)) }
	a.handleEvent(event(annaJID, annaJID, false, "M1", says("hers")))
	mine := domain.MessageRecord{ID: "M2", ChatID: annaJID.String(), AccountID: "acc", SenderID: "me", FromMe: true, Kind: domain.MessageKindText, Body: "mine", CreatedAt: domain.NowISO(), Reactions: []domain.Reaction{}}
	if err := acc.store.UpsertMessage(mine); err != nil {
		t.Fatal(err)
	}
	last := func() *domain.LastReaction {
		d, err := m.GetChat("acc", annaJID.String())
		if err != nil {
			t.Fatal(err)
		}
		// The list asks another way: it has to say the same
		list, _, err := m.ListChats("acc", domain.ChatFilterAll, "", 500)
		if err != nil || len(list) != 1 || list[0].LastMessage == nil || list[0].LastMessage.ID != d.LastMessage.ID ||
			!reflect.DeepEqual(list[0].LastReaction, d.LastReaction) {
			t.Fatalf("%+v %+v %v", list, d.LastReaction, err)
		}
		return d.LastReaction
	}
	react := func(id, emoji, at string) {
		a.callbacks.OnReaction(annaJID.String(), id, domain.Reaction{SenderID: annaJID.String(), SenderName: "Anna", Emoji: emoji, UpdatedAt: at})
	}
	soon := domain.FormatTimestamp(time.Now().Add(time.Second))
	react("M1", "👍", soon)
	if last() != nil {
		t.Error("not about me")
	}
	react("M2", "👍", ago(time.Hour))
	if last() != nil {
		t.Error("older than the last message")
	}
	react("M2", "🍊", soon)
	if r := last(); r == nil || r.Emoji != "🍊" || r.Message.Body != "mine" || r.FromMe {
		t.Errorf("%+v", r)
	}
	react("M2", "", soon)
	if last() != nil {
		t.Error("taken back, still there")
	}
}

// A favorite has no sum of its picture, and the library calls every such picture wrong.
func TestFavoriteWithoutItsSum(t *testing.T) {
	bad := whatsmeow.ErrInvalidMediaSHA256
	if data, err := stickerData([]byte("webp"), bad, nil); err != nil || string(data) != "webp" {
		t.Fatal(string(data), err)
	}
	if data, err := stickerData([]byte("webp"), bad, []byte{1}); err == nil || data != nil {
		t.Fatal("a wrong picture was taken")
	}
	if _, err := stickerData(nil, whatsmeow.ErrInvalidMediaHMAC, nil); err == nil {
		t.Fatal("a broken file was taken")
	}
}

func TestStickerSound(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(&events.AppState{Index: []string{"favoriteSticker", "x"}, SyncActionValue: &waSyncAction.SyncActionValue{Timestamp: proto.Int64(time.Now().UnixMilli()),
		StickerAction: &waSyncAction.StickerAction{FileEncSHA256: bytes.Repeat([]byte{7}, 32), IsFavorite: proto.Bool(true),
			Audio: &waSyncAction.StickerAudio{DirectPath: proto.String("/s"), FileEncSHA256: bytes.Repeat([]byte{8}, 32), Mimetype: proto.String("audio/ogg; codecs=opus")}}}})
	list, err := m.Stickers("acc")
	if err != nil || len(list) != 1 || list[0].SoundURL == "" {
		t.Fatalf("%+v %v", list, err)
	}
	if err := putFile(filepath.Join(acc.dir, "stickers", strings.Repeat("08", 32)+".sound"), []byte("ogg")); err != nil {
		t.Fatal(err)
	}
	path, mime, err := m.StickerSound(context.Background(), "acc", list[0].ID)
	if err != nil || mime != "audio/ogg" || filepath.Base(path) != strings.Repeat("08", 32)+".sound" {
		t.Fatal(path, mime, err)
	}
}
