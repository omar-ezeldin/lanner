package wa

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func TestOneLine(t *testing.T) {
	for body, want := range map[string]string{
		"*hi* there":      "hi there",
		"_*both*_ ok":     "both ok",
		"2*3*4 = 24":      "2*3*4 = 24",
		"a\n\nb":          "a b",
		"snake_case_name": "snake_case_name",
	} {
		if got := oneLine(&domain.MessageRecord{Body: body}); got != want {
			t.Errorf("%q: %q, want %q", body, got, want)
		}
	}
	if got := oneLine(&domain.MessageRecord{Kind: domain.MessageKindImage, Media: &domain.MediaAttachment{}}); got != "Photo" {
		t.Error(got)
	}
	if toMe(&domain.MessageRecord{MessageExtra: domain.MessageExtra{Mentions: []domain.Mention{{ID: "x"}}}}) || !toMe(&domain.MessageRecord{MessageExtra: domain.MessageExtra{Mentions: []domain.Mention{{ID: "me"}}}}) {
		t.Error("mentions")
	}
}

// Two hundred that came while the computer slept make no sound; one that is new does.
func TestNewsIsOnlyWhatIsNew(t *testing.T) {
	m, acc, a := linkedPhone(t)
	var got []News
	defer m.OnNews(func(n News) { got = append(got, n) }, func(int) {})()
	put := func(id string, at time.Time, change func(*domain.MessageRecord)) {
		msg := domain.MessageRecord{ID: id, ChatID: annaJID.String(), SenderID: annaJID.String(), SenderName: "Anna",
			Kind: domain.MessageKindText, Body: "hello " + id, CreatedAt: domain.FormatTimestamp(at)}
		if change != nil {
			change(&msg)
		}
		_ = a.callbacks.OnMessage(msg)
	}
	for i := range 200 {
		put("old"+string(rune('a'+i%26))+string(rune('a'+i/26)), time.Now().Add(-time.Hour), nil)
	}
	put("mine", time.Now(), func(r *domain.MessageRecord) { r.FromMe = true })
	if len(got) != 0 {
		t.Fatalf("told about %d old ones", len(got))
	}
	put("new", time.Now(), nil)
	if len(got) != 1 || got[0].Text != "hello new" || got[0].ChatID != annaJID.String() {
		t.Fatalf("%+v", got)
	}
	yes := true
	if _, err := acc.store.SetChatMute(annaJID.String(), &yes, nil); err != nil {
		t.Fatal(err)
	}
	put("quiet", time.Now(), nil)
	if len(got) != 1 {
		t.Fatal("a muted chat was heard")
	}
	put("tome", time.Now(), func(r *domain.MessageRecord) { r.Mentions = []domain.Mention{{ID: "me", Name: "Me"}} })
	if len(got) != 2 {
		t.Fatal("a mention in a muted chat was not heard")
	}
}

// The phone takes the voice mark off when it forwards one: it still has to play, not lie there as a file.
func TestForwardedVoicePlays(t *testing.T) {
	m, acc, a := linkedPhone(t)
	sound := &waE2E.AudioMessage{Mimetype: proto.String("audio/ogg; codecs=opus"), Seconds: proto.Uint32(21), FileLength: proto.Uint64(51933),
		ContextInfo: &waE2E.ContextInfo{IsForwarded: proto.Bool(true)}}
	a.handleEvent(event(annaJID, annaJID, false, "A1", &waE2E.Message{AudioMessage: sound}))
	a.handleEvent(event(annaJID, meJID, true, "A2", &waE2E.Message{AudioMessage: sound}))
	// As the first versions kept it
	if err := acc.store.UpsertMessage(domain.MessageRecord{ID: "A3", ChatID: annaJID.String(), AccountID: "acc", SenderID: annaJID.String(),
		Kind: domain.MessageKindAudio, Reactions: []domain.Reaction{}, CreatedAt: nowISO(),
		Media: &domain.MediaAttachment{MediaID: "A3", Kind: "audio", MimeType: "audio/ogg", FullURL: "/api/file?messageId=A3", DurationMs: 21000}}); err != nil {
		t.Fatal(err)
	}
	got := messages(t, m, annaJID)
	if len(got) != 3 {
		t.Fatalf("%d messages", len(got))
	}
	for _, r := range got {
		if r.VoiceNote == nil || r.Media != nil || r.VoiceNote.DurationMs != 21000 || r.VoiceNote.URL == "" || len(r.VoiceNote.Waveform) == 0 {
			t.Errorf("%s: %+v", r.ID, r)
		}
		if r.ID != "A3" && !r.Forwarded {
			t.Errorf("%s isn't marked as forwarded", r.ID)
		}
	}
}

type pictured struct {
	Phone
	data []byte
	err  error
	asks int

	played chan string
}

func (p *pictured) Avatar(context.Context, string, bool) ([]byte, error) {
	p.asks++
	return p.data, p.err
}

// The own picture is fetched once there is a connection, and its address changes with it.
func TestOwnPicture(t *testing.T) {
	m, acc, a := linkedPhone(t)
	acc.summary.AvatarURL = "/api/avatar?accountId=acc&id=15550000001%40s.whatsapp.net"
	p := &pictured{Phone: a, err: errOffline}
	acc.client = p
	was := acc.snapshot().AvatarURL
	m.ownPicture(acc)
	if acc.snapshot().AvatarURL != was {
		t.Fatal("changed without a picture")
	}
	p.data, p.err = []byte("one"), nil
	m.ownPicture(acc)
	one := acc.snapshot().AvatarURL
	if one == was || acc.ownID() != "15550000001@s.whatsapp.net" {
		t.Fatal(one)
	}
	if path, err := m.Avatar(context.Background(), "acc", acc.ownID(), false); err != nil || path != acc.avatarFile(acc.ownID()) {
		t.Fatal(path, err)
	}
	m.ownPicture(acc)
	if p.asks != 2 {
		t.Errorf("asked %d times", p.asks)
	}
	_ = os.Remove(acc.avatarFile(acc.ownID())) // as when the phone says that it changed
	p.data = []byte("two")
	m.ownPicture(acc)
	if two := acc.snapshot().AvatarURL; two == one || strings.Count(two, "&v=") != 1 {
		t.Error(two)
	}
}

func (p *pictured) MarkPlayed(_ context.Context, _, _, id string) error {
	p.played <- id
	return nil
}

// Heard by them, heard by me here, heard by me on the phone.
func TestListened(t *testing.T) {
	m, acc, a := linkedPhone(t)
	voice := &waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(3), Mimetype: proto.String("audio/ogg")}}
	a.handleEvent(event(annaJID, meJID, true, "V1", voice))
	a.handleEvent(event(annaJID, annaJID, false, "V2", voice))
	a.handleEvent(event(annaJID, annaJID, false, "V3", voice))
	heard := func(id string) bool {
		msg, err := acc.store.GetMessage(id)
		if err != nil {
			t.Fatal(err)
		}
		return msg.VoiceNote.Listened
	}
	src := types.MessageSource{Chat: annaJID, Sender: annaJID}
	a.handleEvent(&events.Receipt{MessageSource: src, MessageIDs: []string{"V1"}, Timestamp: time.Now(), Type: types.ReceiptTypeRead})
	if heard("V1") {
		t.Error("read is not played")
	}
	a.handleEvent(&events.Receipt{MessageSource: src, MessageIDs: []string{"V1"}, Timestamp: time.Now(), Type: types.ReceiptTypePlayed})
	if !heard("V1") {
		t.Error("played, and not shown")
	}
	mine := types.MessageSource{Chat: annaJID, Sender: meJID, IsFromMe: true}
	a.handleEvent(&events.Receipt{MessageSource: mine, MessageIDs: []string{"V2"}, Timestamp: time.Now(), Type: types.ReceiptTypePlayedSelf})
	if !heard("V2") || heard("V3") {
		t.Error("played on the phone")
	}
	p := &pictured{Phone: a, played: make(chan string, 4)}
	acc.client = p
	for range 2 {
		if err := m.MarkPlayed("acc", annaJID.String(), "V3"); err != nil {
			t.Fatal(err)
		}
	}
	if id := <-p.played; id != "V3" || !heard("V3") {
		t.Error(id)
	}
	time.Sleep(20 * time.Millisecond)
	if len(p.played) != 0 {
		t.Error("told twice")
	}
	if err := a.MarkPlayed(context.Background(), annaJID.String(), annaJID.String(), "V3"); err != nil {
		t.Error("quiet: nobody is told", err)
	}
}

// The words under a photo change, the photo stays; and not after WhatsApp stops taking it.
func TestCaption(t *testing.T) {
	m, acc, a := linkedPhone(t)
	raw, _ := proto.Marshal(&waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: proto.String("old"), DirectPath: proto.String("/p"), MediaKey: []byte{1}}})
	msg, err := a.build(context.Background(), domain.SendMessageInput{Raw: raw}, "new", nil)
	if err != nil || msg.GetImageMessage().GetCaption() != "new" || msg.GetImageMessage().GetDirectPath() != "/p" {
		t.Fatal(msg, err)
	}
	late := domain.MessageRecord{ID: "P1", ChatID: annaJID.String(), AccountID: "acc", SenderID: "me", FromMe: true, Kind: domain.MessageKindImage, Body: "old",
		CreatedAt: domain.FormatTimestamp(time.Now().Add(-time.Hour)), Reactions: []domain.Reaction{}, Media: &domain.MediaAttachment{MediaID: "P1", Kind: "image", Caption: "old"}}
	a.handleEvent(event(annaJID, annaJID, false, "T1", &waE2E.Message{Conversation: proto.String("hi")}))
	if err := acc.store.UpsertMessage(late); err != nil {
		t.Fatal(err)
	}
	if _, err := m.EditMessage(context.Background(), "acc", annaJID.String(), "P1", "new", nil); err == nil {
		t.Error("too late, and taken")
	}
	got, err := acc.store.EditMessage(annaJID.String(), "P1", "new")
	if err != nil || got.Body != "new" || got.Media == nil || got.Media.Caption != "new" {
		t.Errorf("%+v %v", got, err)
	}
}
