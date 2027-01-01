package wa

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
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
	job, over := m.startSending("acc", annaJID.String(), "UP", false, cancel)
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
	job, over := m.startSending("acc", annaJID.String(), "OUT", false, cancel)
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

// pretendPhone is a phone that is there or not, and never reaches anybody.
type pretendPhone struct {
	*WhatsmeowAdapter
	mu   sync.Mutex
	on   bool
	sent []string
	read []string
	at   time.Time
	fail bool
	file []byte // of the last one
	once bool
}

func (p *pretendPhone) IsConnected() bool { p.mu.Lock(); defer p.mu.Unlock(); return p.on }

func (p *pretendPhone) SendMessage(_ context.Context, in domain.SendMessageInput, id string) (SendReceipt, error) {
	if in.Body == "slow" {
		time.Sleep(150 * time.Millisecond)
	}
	if !in.Leaving() {
		return SendReceipt{}, context.Canceled
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.fail {
		return SendReceipt{}, errOffline
	}
	p.sent, p.file, p.once = append(p.sent, in.Body), in.File, in.ViewOnce
	return SendReceipt{MessageID: id, Timestamp: p.at, SenderJID: meJID.String()}, nil
}

func (p *pretendPhone) MarkRead(_ context.Context, _ string, some []store.Unread) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.on {
		return errOffline
	}
	for _, u := range some {
		p.read = append(p.read, u.ID)
	}
	return nil
}

func (p *pretendPhone) Download(context.Context, domain.MessageRecord, []byte) ([]byte, error) {
	return []byte("from WhatsApp"), nil
}

func (p *pretendPhone) got(list *[]string) []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(*list)
}

func pretend(t *testing.T) (*Manager, *managedAccount, *pretendPhone) {
	m, acc, a := linkedPhone(t)
	m.SetQuiet(false)
	a.handleEvent(event(annaJID, annaJID, false, "M1", says("one")))
	p := &pretendPhone{WhatsmeowAdapter: a, on: true, at: time.Now()}
	acc.mu.Lock()
	acc.client = p
	acc.mu.Unlock()
	return m, acc, p
}

func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for range 2000 { // Only as long as it takes: a slow computer with -race needs more than two seconds for thousands of files
		if ok() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal(what)
}

func TestLeavesInTheOrderItWasSent(t *testing.T) {
	m, _, p := pretend(t)
	write := func(body string) {
		if _, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: body}); err != nil {
			t.Fatal(err)
		}
	}
	write("slow")
	write("fast")
	until(t, "not sent", func() bool { return len(p.got(&p.sent)) == 2 })
	if got := p.got(&p.sent); got[0] != "slow" {
		t.Fatalf("overtaken: %v", got)
	}
	defer func(d time.Duration) { textWait = d }(textWait)
	textWait = 10 * time.Millisecond // and it doesn't wait for ever
	write("slow")
	write("fast")
	until(t, "not sent", func() bool { return len(p.got(&p.sent)) == 4 })
	if got := p.got(&p.sent); got[2] != "fast" {
		t.Fatalf("waited too long: %v", got)
	}
}

func TestOwnMessagesGetWhatsAppsTime(t *testing.T) {
	m, acc, p := pretend(t)
	p.at = time.Now().Add(-40 * time.Second).Truncate(time.Second) // this computer is ahead
	sent, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: "mine"})
	if err != nil {
		t.Fatal(err)
	}
	until(t, "not sent", func() bool { got, _ := acc.store.GetMessage(sent.ID); return got.Status == domain.MessageStatusSent })
	got, _ := acc.store.GetMessage(sent.ID)
	if at, _ := time.Parse(time.RFC3339, got.CreatedAt); !at.Equal(p.at) {
		t.Fatalf("still this computer's time: %s, not %s", got.CreatedAt, p.at)
	}
}

func TestReadWithoutAConnectionIsToldLater(t *testing.T) {
	m, acc, p := pretend(t)
	p.on = false
	if err := m.MarkRead("acc", annaJID.String(), ""); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	p.mu.Lock()
	p.on = true
	p.mu.Unlock()
	p.callbacks.OnConnection(domain.ConnectionStateConnected, "")
	until(t, "never told", func() bool { return slices.Equal(p.got(&p.read), []string{"M1"}) })
	m.tellReads(acc)
	if got := p.got(&p.read); len(got) != 1 {
		t.Fatalf("told twice: %v", got)
	}
}

func TestQuietReadingIsNeverTold(t *testing.T) {
	m, acc, p := pretend(t)
	m.SetQuiet(true)
	if err := m.MarkRead("acc", annaJID.String(), ""); err != nil {
		t.Fatal(err)
	}
	m.SetQuiet(false)
	m.tellReads(acc)
	if got := p.got(&p.read); len(got) != 0 {
		t.Fatalf("told: %v", got)
	}
}

func TestNamesThatBeginTheSame(t *testing.T) {
	calls := map[string]string{"Sam": "1", "Sam Lee": "2", "سام": "3"}
	for body, want := range map[string]string{
		"@Sam and @Sam Lee":  "@1 and @2",
		"@Sam Lee and @Sam!": "@2 and @1!",
		"@Samuel, a@b @":     "@Samuel, a@b @",
		"أهلا @سام":          "أهلا @3",
	} {
		if got := named(body, calls); got != want {
			t.Errorf("%q: %q, not %q", body, got, want)
		}
	}
}

func TestAnEditKeepsItsMentions(t *testing.T) {
	_, acc, a := linkedPhone(t)
	group := types.NewJID("120363000000000001", types.GroupServer)
	who := []domain.Mention{{ID: annaJID.String(), Name: "Anna from work"}}
	in := domain.SendMessageInput{ChatID: group.String(), Body: "ask @Anna from work", Mentions: who}
	msg, err := a.edited(context.Background(), group, in)
	if err != nil {
		t.Fatal(err)
	}
	x := msg.GetExtendedTextMessage()
	if x.GetText() != "ask @"+annaJID.User || !slices.Equal(x.GetContextInfo().GetMentionedJID(), []string{annaJID.String()}) {
		t.Fatalf("got %v", msg)
	}
	a.handleEvent(event(annaJID, annaJID, false, "M1", says("one")))
	if err := acc.store.SetMentions("M1", who); err != nil {
		t.Fatal(err)
	}
	if got, _ := acc.store.GetMessage("M1"); len(got.Mentions) != 1 {
		t.Fatalf("not kept: %+v", got)
	}
}

func TestAPassedOnFileCanBeTriedAgain(t *testing.T) {
	m, acc, p := pretend(t)
	photo := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), FileSHA256: []byte("x")}}
	p.handleEvent(event(annaJID, annaJID, false, "PIC", photo))
	pic, err := acc.store.GetMessage("PIC")
	if err != nil {
		t.Fatal(err)
	}
	p.fail = true
	media := *pic.Media
	media.FullURL = "/api/file?accountId=acc&messageId=PIC"
	sent, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Kind: domain.MessageKindImage, Media: &media, Forwarded: true})
	if err != nil {
		t.Fatal(err)
	}
	until(t, "didn't fail", func() bool { got, _ := acc.store.GetMessage(sent.ID); return got.Status == domain.MessageStatusFailed })
	p.mu.Lock()
	p.fail = false
	p.mu.Unlock()
	if _, err := m.Resend(context.Background(), "acc", annaJID.String(), sent.ID); err != nil {
		t.Fatalf("can't be tried again: %v", err)
	}
	until(t, "not sent", func() bool { got, _ := acc.store.GetMessage(sent.ID); return got.Status == domain.MessageStatusSent })
	if string(p.file) != "from WhatsApp" {
		t.Fatal("sent without its file")
	}
}

func TestAnOldFileGoesUpAgain(t *testing.T) {
	m, acc, p := pretend(t)
	blob, err := acc.media.PutBytes([]byte("the photo"), "image/jpeg", "a.jpg")
	if err != nil {
		t.Fatal(err)
	}
	photo := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), DirectPath: proto.String("/old")}}
	forward := func(id string, at time.Time) []byte {
		t.Helper()
		e := event(annaJID, annaJID, false, id, photo)
		e.Info.Timestamp = at
		p.handleEvent(e)
		if err := acc.store.SetFile(id, blob.SHA256); err != nil {
			t.Fatal(err)
		}
		pic, err := acc.store.GetMessage(id)
		if err != nil {
			t.Fatal(err)
		}
		media := *pic.Media
		media.FullURL = "/api/file?accountId=acc&messageId=" + id
		sent, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Kind: domain.MessageKindImage, Media: &media, Forwarded: true})
		if err != nil {
			t.Fatal(err)
		}
		until(t, "not sent", func() bool { got, _ := acc.store.GetMessage(sent.ID); return got.Status == domain.MessageStatusSent })
		return p.file
	}
	if got := forward("NEW", time.Now()); got != nil {
		t.Fatal("a new one needn't go up again")
	}
	if got := forward("OLD", time.Now().AddDate(0, -3, 0)); string(got) != "the photo" {
		t.Fatal("only its old address went out")
	}
	msg := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), Width: proto.Uint32(7), DirectPath: proto.String("/old")}}
	moveTo(msg, whatsmeow.UploadResponse{DirectPath: "/new", MediaKey: []byte("k")})
	if i := msg.ImageMessage; i.GetDirectPath() != "/new" || string(i.MediaKey) != "k" || i.GetWidth() != 7 {
		t.Fatalf("%v", i)
	}
}
