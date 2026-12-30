package wa

import (
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// What can be opened only once. WhatsApp keeps it from computers: they are told that something came, no more.
// Lanner can send it, and then keeps no copy in the chat, like the phone.

var onceWords = map[string]string{"photo": "photo", "video": "video", "voice": "voice message", "message": "message"}

// markOnce makes a record say what it was. Nothing of the content stays in it.
func markOnce(rec *domain.MessageRecord, what string) {
	rec.Kind, rec.ViewOnce = domain.MessageKindText, what
	rec.Media, rec.VoiceNote, rec.Raw, rec.Link, rec.Mentions = nil, nil, nil, nil, nil
	rec.Body = "View-once " + onceWords[what]
	if !rec.FromMe {
		rec.Body += ". Open it on your phone."
	}
	rec.Dir = domain.TextDirectionLTR
}

// onceIn finds what is marked to be opened once, with or without the wrapping. Empty: nothing.
func onceIn(msg *waE2E.Message, wrapped bool) (what string, ci *waE2E.ContextInfo) {
	// The sharper copy of one is no less secret
	if inner := msg.GetAssociatedChildMessage().GetMessage(); inner != nil {
		msg = inner
	}
	for _, w := range []*waE2E.FutureProofMessage{msg.GetViewOnceMessage(), msg.GetViewOnceMessageV2(), msg.GetViewOnceMessageV2Extension()} {
		if inner := w.GetMessage(); inner != nil {
			msg, wrapped = inner, true
		}
	}
	switch {
	case msg.GetImageMessage() != nil && (wrapped || msg.GetImageMessage().GetViewOnce()):
		return "photo", msg.GetImageMessage().GetContextInfo()
	case msg.GetVideoMessage() != nil && (wrapped || msg.GetVideoMessage().GetViewOnce()):
		return "video", msg.GetVideoMessage().GetContextInfo()
	case msg.GetAudioMessage() != nil && (wrapped || msg.GetAudioMessage().GetViewOnce()):
		return "voice", msg.GetAudioMessage().GetContextInfo()
	case wrapped:
		return "message", nil
	}
	return "", nil
}

// asOnce makes a message that can be opened once. No small picture goes with it: that could be seen for ever.
func asOnce(msg *waE2E.Message) (*waE2E.Message, error) {
	yes := proto.Bool(true)
	switch {
	case msg.ImageMessage != nil:
		msg.ImageMessage.ViewOnce, msg.ImageMessage.JPEGThumbnail = yes, nil
	case msg.VideoMessage != nil:
		msg.VideoMessage.ViewOnce, msg.VideoMessage.JPEGThumbnail = yes, nil
	case msg.AudioMessage.GetPTT():
		msg.AudioMessage.ViewOnce = yes
		return &waE2E.Message{ViewOnceMessageV2Extension: &waE2E.FutureProofMessage{Message: msg}}, nil
	default:
		// Never as something that stays
		return nil, domain.NewTransportError(domain.ErrCodeValidation, "this can't be sent to be opened once", false)
	}
	return &waE2E.Message{ViewOnceMessageV2: &waE2E.FutureProofMessage{Message: msg}}, nil
}
