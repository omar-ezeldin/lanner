package wa

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
)

func smallPicture(w, h int) []byte {
	var b bytes.Buffer
	_ = jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, w, h)), nil)
	return b.Bytes()
}

type knownLinks struct {
	ready, later *domain.LinkPreview
	asked        chan string
}

func (k *knownLinks) Ready(string) *domain.LinkPreview { return k.ready }
func (k *knownLinks) Get(_ context.Context, address string) *domain.LinkPreview {
	k.asked <- address
	return k.later
}

type linkSender struct {
	Phone
	got chan domain.SendMessageInput
}

func (s *linkSender) IsConnected() bool { return true }
func (s *linkSender) SendMessage(_ context.Context, in domain.SendMessageInput, id string) (SendReceipt, error) {
	s.got <- in
	return SendReceipt{MessageID: id, Timestamp: time.Now(), SenderJID: meJID.String()}, nil
}

func TestLinksThatComeIn(t *testing.T) {
	_, acc, a := linkedPhone(t)
	send := func(id string, m *waE2E.ExtendedTextMessage) domain.MessageRecord {
		a.handleEvent(event(annaJID, annaJID, false, id, &waE2E.Message{ExtendedTextMessage: m}))
		rec, err := acc.store.GetMessage(id)
		if err != nil {
			t.Fatal(id, err)
		}
		return rec
	}
	card := func(text, at string) *waE2E.ExtendedTextMessage {
		return &waE2E.ExtendedTextMessage{Text: proto.String(text), MatchedText: proto.String(at), Title: proto.String("A  title"), JPEGThumbnail: smallPicture(100, 60)}
	}
	if l := send("L1", card("see https://example.com/a", "https://example.com/a")).Link; l == nil || l.Title != "A title" || l.Width != 100 || l.FullURL != "" {
		t.Fatalf("%+v", l)
	}
	if l := send("L2", card("see example.com/a", "example.com/a")).Link; l == nil || l.URL != "https://example.com/a" {
		t.Fatalf("%+v", l)
	}
	// A card must not say one place and lead to another
	for i, bad := range []*waE2E.ExtendedTextMessage{card("see https://example.com", "https://evil.example"), card("javascript:alert(1)", "javascript:alert(1)"),
		card("https://me@example.com", "https://me@example.com"), {Text: proto.String("https://example.com"), MatchedText: proto.String("https://example.com")}} {
		if l := send("B"+string(rune('0'+i)), bad).Link; l != nil {
			t.Errorf("%d: %+v", i, l)
		}
	}
	large := card("https://example.com/b", "https://example.com/b")
	large.ThumbnailDirectPath, large.ThumbnailWidth, large.ThumbnailHeight = proto.String("/x"), proto.Uint32(1200), proto.Uint32(630)
	if l := send("L3", large).Link; l == nil || l.FullURL != a.file("L3") || l.Width != 1200 {
		t.Fatalf("%+v", l)
	}
	if f, err := acc.store.MessageFile("L3"); err != nil || f.Mime != "image/jpeg" || len(f.Raw) == 0 {
		t.Fatal(f.Mime, err)
	}
	if _, err := acc.store.MessageFile("L1"); err == nil {
		t.Error("a file that isn't there")
	}
}

func TestLinksThatGoOut(t *testing.T) {
	m, acc, a := linkedPhone(t)
	a.handleEvent(event(annaJID, annaJID, false, "M1", says("one")))
	p := &linkSender{Phone: a, got: make(chan domain.SendMessageInput, 4)}
	acc.client = p
	const at = "https://example.com/a"
	card := &domain.LinkPreview{URL: at, Title: "T", ThumbURL: media.DataURL("image/jpeg", smallPicture(400, 200)), Width: 9, Height: 9, FullURL: "/api/file?x"}
	known := &knownLinks{asked: make(chan string, 4)}
	m.links = known
	send := func(in domain.SendMessageInput) (domain.MessageRecord, domain.SendMessageInput) {
		t.Helper()
		in.AccountID, in.ChatID = "acc", annaJID.String()
		msg, err := m.SendMessage(context.Background(), in)
		if err != nil {
			t.Fatal(err)
		}
		return msg, <-p.got
	}
	known.ready = card
	if msg, in := send(domain.SendMessageInput{Body: "see " + at, LinkURL: at}); msg.Link == nil || in.Link == nil || len(known.asked) != 0 {
		t.Fatal("known, and not there")
	}
	// Not there yet: shown without, sent with
	known.ready, known.later = nil, card
	msg, in := send(domain.SendMessageInput{Body: "see " + at, LinkURL: at})
	if msg.Link != nil || in.Link == nil || <-known.asked != at {
		t.Fatal("not waited for")
	}
	for i := 0; ; i++ {
		if now, _ := acc.store.GetMessage(msg.ID); now.Link != nil {
			break
		} else if i > 200 {
			t.Fatal("never shown")
		}
		time.Sleep(5 * time.Millisecond)
	}
	// Nothing found, or not wanted: a plain text
	known.later = nil
	if _, in := send(domain.SendMessageInput{Body: "see " + at, LinkURL: at}); in.Link != nil {
		t.Fatal("made up")
	}
	<-known.asked
	// Forwarded: the site isn't asked, and the size is the picture's own
	if msg, _ := send(domain.SendMessageInput{Body: at, Link: card, Forwarded: true}); msg.Link == nil || msg.Link.Width != 400 || msg.Link.FullURL != "" {
		t.Fatalf("%+v", msg.Link)
	}
	for _, in := range []domain.SendMessageInput{{Body: at}, {Body: "no address", LinkURL: at}, {Body: "no address", Link: card}} {
		if msg, _ := send(in); msg.Link != nil {
			t.Error("a preview for", in.Body)
		}
	}
	if len(known.asked) != 0 {
		t.Error("a site was asked")
	}

	a.cli = nil
	out, err := a.build(context.Background(), domain.SendMessageInput{Link: msgLink(card)}, "see "+at, nil)
	x := out.GetExtendedTextMessage()
	if err != nil || x.GetMatchedText() != at || x.GetTitle() != "T" || len(x.GetJPEGThumbnail()) == 0 || x.GetText() != "see "+at {
		t.Fatalf("%v %v", x, err)
	}
	if l := linkOf(x); l == nil || l.URL != at || l.Title != "T" || l.Width != 300 {
		t.Fatalf("%+v", l)
	}
}

func msgLink(l *domain.LinkPreview) *domain.LinkPreview { return ownLink(l, l.URL) }
