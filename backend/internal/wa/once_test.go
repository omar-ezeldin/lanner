package wa

import (
	"context"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestWhatComesToBeOpenedOnce(t *testing.T) {
	_, acc, a := linkedPhone(t)
	in := func(m *waE2E.Message) *waE2E.FutureProofMessage { return &waE2E.FutureProofMessage{Message: m} }
	image := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), Caption: proto.String("secret"), JPEGThumbnail: []byte("x")}}
	marked := &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), ViewOnce: proto.Bool(true), JPEGThumbnail: []byte("x")}}
	for id, one := range map[string]struct {
		msg  *waE2E.Message
		what string
	}{
		"A": {&waE2E.Message{ViewOnceMessageV2: in(image)}, "photo"},
		"B": {&waE2E.Message{ViewOnceMessage: in(&waE2E.Message{VideoMessage: &waE2E.VideoMessage{}})}, "video"},
		"C": {&waE2E.Message{ViewOnceMessageV2Extension: in(&waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true)}})}, "voice"},
		"D": {marked, "photo"}, // without the wrapping
	} {
		e := event(annaJID, annaJID, false, id, one.msg)
		e.RawMessage = one.msg
		a.handleEvent(e)
		got, err := acc.store.GetMessage(id)
		if err != nil || got.ViewOnce != one.what || got.Media != nil || got.VoiceNote != nil || len(acc.store.Raw(id)) > 0 || got.Kind != domain.MessageKindText {
			t.Errorf("%s: %+v %v", id, got, err)
		}
		if want := "View-once " + onceWords[one.what] + ". Open it on your phone."; got.Body != want {
			t.Errorf("%s: %q", id, got.Body)
		}
	}
}

func TestSendingToBeOpenedOnce(t *testing.T) {
	m, acc, p := pretend(t)
	blob, err := acc.media.PutBytes([]byte("voice"), "audio/webm", "v.webm")
	if err != nil {
		t.Fatal(err)
	}
	in := domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Kind: domain.MessageKindVoice, ViewOnce: true, VoiceNote: &domain.VoiceNote{MediaID: blob.SHA256, MimeType: "audio/webm"}}
	p.fail = true
	sent, err := m.SendMessage(context.Background(), in)
	if err != nil {
		t.Fatal(err)
	}
	until(t, "didn't fail", func() bool { got, _ := acc.store.GetMessage(sent.ID); return got.Status == domain.MessageStatusFailed })
	p.mu.Lock()
	p.fail = false
	p.mu.Unlock()
	if _, err := m.Resend(context.Background(), "acc", annaJID.String(), sent.ID); err != nil {
		t.Fatal(err)
	}
	until(t, "not sent", func() bool { got, _ := acc.store.GetMessage(sent.ID); return got.Status == domain.MessageStatusSent })
	if !p.once {
		t.Fatal("tried again, it went out as one that stays")
	}
	got, _ := acc.store.GetMessage(sent.ID)
	if _, err := acc.store.MessageFile(sent.ID); got.ViewOnce != "voice" || got.VoiceNote != nil || err == nil || got.Body != "View-once voice message" {
		t.Fatalf("%+v", got)
	}
	until(t, "the recording is still on this computer", func() bool { _, err := acc.media.FindByHash(blob.SHA256); return err != nil })
	if _, err := m.EditMessage(context.Background(), "acc", annaJID.String(), sent.ID, "words", nil); err == nil {
		t.Fatal("it was changed into a text")
	}
	if _, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: "words", ViewOnce: true}); err == nil {
		t.Fatal("a text can't be opened once")
	}

	out, err := asOnce(&waE2E.Message{ImageMessage: &waE2E.ImageMessage{JPEGThumbnail: []byte("x")}})
	if i := out.GetViewOnceMessageV2().GetMessage().GetImageMessage(); err != nil || !i.GetViewOnce() || i.JPEGThumbnail != nil {
		t.Fatalf("%v %v", out, err)
	}
	if _, err := asOnce(&waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{}}); err == nil {
		t.Fatal("a file went out as one that stays")
	}
}
