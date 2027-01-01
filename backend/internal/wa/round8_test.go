package wa

import (
	"bytes"
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

type revoking struct {
	*pretendPhone
	ids *[]string
}

func (r revoking) DeleteMessage(_ context.Context, _, id string) error {
	*r.ids = append(*r.ids, id)
	return nil
}

func TestDeletingAnHDPhotoTakesBothBack(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(event(annaJID, meJID, true, "P", smallPhoto("sea")))
	p.handleEvent(event(annaJID, meJID, true, "H", sharpPhoto("P", inHD)))
	var ids []string
	setPhone(acc, revoking{p, &ids})
	if _, err := m.DeleteMessage(context.Background(), "acc", annaJID.String(), "P", "everyone"); err != nil {
		t.Fatal(err)
	}
	if len(ids) != 2 {
		t.Fatalf("taken back: %v", ids)
	}
}

// onlySmall is WhatsApp without the sharp file.
type onlySmall struct{ *pretendPhone }

func (onlySmall) Download(_ context.Context, _ domain.MessageRecord, raw []byte) ([]byte, error) {
	var msg waE2E.Message
	_ = proto.Unmarshal(raw, &msg)
	if path := msg.GetImageMessage().GetDirectPath(); path != "/small" {
		return nil, domain.NewTransportError(domain.ErrCodeNotFound, "gone", false)
	}
	return []byte("the small one"), nil
}

func TestSharpNotThereSmallIs(t *testing.T) {
	for _, way := range []string{"live", "history"} {
		t.Run(way, func(t *testing.T) {
			m, acc, p := pretend(t)
			setPhone(acc, onlySmall{p})
			before := int64(0)
			if way == "live" {
				p.handleEvent(small())
				if one, err := acc.store.GetMessage("P"); err == nil {
					before = one.Media.SizeBytes
				}
				p.handleEvent(sharpE())
			} else {
				now := time.Now().Unix()
				p.handleEvent(histOf(annaJID, 0, web(annaJID, "H", false, annaJID, now, sharpPhoto("P", inHD)), web(annaJID, "P", false, annaJID, now, smallPhoto("sea"))))
			}
			path, _, _, err := m.File(context.Background(), "acc", "P")
			if err != nil {
				t.Fatalf("WhatsApp still has the small one, but: %v", err)
			}
			if data, _ := os.ReadFile(path); string(data) != "the small one" {
				t.Fatalf("got %q", data)
			}
			if one, _ := acc.store.GetMessage("P"); before != 0 && one.Media.SizeBytes != before {
				t.Fatalf("it says %d, the small one had %d", one.Media.SizeBytes, before)
			}
		})
	}
}

type slowVotes struct{ *fakeClient }

func (s slowVotes) VotePoll(ctx context.Context, chat, sender string, fromMe bool, id string, options []string) error {
	time.Sleep(100 * time.Millisecond)
	return s.fakeClient.VotePoll(ctx, chat, sender, fromMe, id, options)
}

func TestTwoQuickVotesAreBothSent(t *testing.T) {
	m, err := NewManager(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = m.Close() }()
	if _, err := m.CreateAccount(AccountConfig{ID: "a", Label: "Me", DisplayName: "Me"}); err != nil {
		t.Fatal(err)
	}
	fake := &fakeClient{connected: true}
	if err := m.AttachClient("a", slowVotes{fake}); err != nil {
		t.Fatal(err)
	}
	st, _ := m.GetStore("a")
	const chat = "group-1@g.us"
	_ = st.UpsertChat(domain.ChatSummary{ID: chat, Title: "Team", IsGroup: true})
	if err := st.UpsertMessage(domain.MessageRecord{ID: "P", ChatID: chat, SenderID: "1@s.whatsapp.net", Kind: domain.MessageKindPoll, Body: "?",
		Poll: &domain.PollData{Question: "?", MultiSelect: true, Options: []domain.PollOption{{ID: "opt-1", Label: "A", VoterIDs: []string{}}, {ID: "opt-2", Label: "B", VoterIDs: []string{}}}}}); err != nil {
		t.Fatal(err)
	}
	var both sync.WaitGroup
	for _, id := range []string{"opt-1", "opt-2"} {
		both.Add(1)
		go func() { defer both.Done(); _, _ = m.VotePoll(context.Background(), "a", chat, "P", id) }()
		time.Sleep(20 * time.Millisecond)
	}
	both.Wait()
	if last := fake.pollVotes[len(fake.pollVotes)-1].options; len(last) != 2 {
		t.Fatalf("shown here: A and B, told to WhatsApp: %v", last)
	}
}

func TestADraftStaysWhenTheMessageCantLeave(t *testing.T) {
	m, acc, _ := linkedPhone(t)
	chat := annaJID.String()
	if err := acc.store.AddChat(domain.ChatSummary{ID: chat, AccountID: "acc", Title: "Anna"}, true); err != nil {
		t.Fatal(err)
	}
	if err := m.SaveDraft("acc", chat, "a long letter"); err != nil {
		t.Fatal(err)
	}
	if _, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: chat, Body: "a long letter"}); err == nil {
		t.Fatal("sent without a connection")
	}
	if c, _ := acc.store.GetChat(chat); c.DraftText != "a long letter" {
		t.Fatalf("draft is %q", c.DraftText)
	}
}

func TestAQuoteKeepsSavedNamesHere(t *testing.T) {
	_, _, a := linkedPhone(t)
	ctx := context.Background()
	if err := a.cli.Store.Contacts.PutContactName(ctx, annaJID, "Anna", "Anna Private"); err != nil {
		t.Fatal(err)
	}
	came := &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("@" + annaJID.User + " come?"),
		ContextInfo: &waE2E.ContextInfo{MentionedJID: []string{annaJID.String()}}}}
	q, ok := a.record(ctx, event(club, benJID, false, "Q", came), came)
	if !ok || q.Body != "@Anna Private come?" {
		t.Fatalf("got %+v", q)
	}
	_, ci := a.context(ctx, club, domain.SendMessageInput{ChatID: club.String(), Body: "yes", Quoted: &q})
	if raw, _ := proto.Marshal(ci); bytes.Contains(raw, []byte("Private")) || !bytes.Contains(raw, []byte("@"+annaJID.User)) {
		t.Fatalf("the quote says %v", ci.GetQuotedMessage())
	}
}

func TestAClearedChatSendsNothingMore(t *testing.T) {
	m, _, p := pretend(t)
	if _, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: "slow"}); err != nil {
		t.Fatal(err)
	}
	if err := m.ClearChat("acc", annaJID.String()); err != nil {
		t.Fatal(err)
	}
	time.Sleep(400 * time.Millisecond)
	if sent := p.got(&p.sent); len(sent) != 0 {
		t.Fatalf("sent after the chat was cleared: %v", sent)
	}
}

func TestAContactDeletedOnThePhoneGetsNoStatus(t *testing.T) {
	_, _, a := linkedPhone(t) // knows that annaLID is annaJID
	ctx := context.Background()
	a.namesInHistory(ctx, &waHistorySync.HistorySync{InlineContacts: []*waHistorySync.InlineContact{
		{PnJID: proto.String(annaJID.String()), LidJID: proto.String(annaLID.String()), FullName: proto.String("Anna")}}})
	// What the library does before it tells
	_ = a.cli.Store.Contacts.PutContactName(ctx, annaJID, "", "")
	a.handlePeople(ctx, &events.Contact{JID: annaJID})
	all, err := a.cli.Store.Contacts.GetAllContacts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for jid, c := range all {
		if c.FullName != "" && (jid == annaJID || jid == annaLID) {
			t.Fatalf("%s would still get a status", jid)
		}
	}
}

func TestNobodyIsOnlineFromLastTime(t *testing.T) {
	_, acc, _ := linkedPhone(t)
	if err := acc.store.UpsertChat(domain.ChatSummary{ID: annaJID.String(), AccountID: "acc", Title: "Anna"}); err != nil {
		t.Fatal(err)
	}
	if err := acc.store.SetChatPresence(annaJID.String(), domain.PresenceStateOnline, ""); err != nil {
		t.Fatal(err)
	}
	if err := acc.store.FailUnsent(); err != nil {
		t.Fatal(err)
	}
	if c, _ := acc.store.GetChat(annaJID.String()); c.Presence != domain.PresenceStateOffline {
		t.Fatalf("still %q", c.Presence)
	}
}
