package wa

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waMmsRetry"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

var (
	errOffline  = domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp is not connected", true)
	errSelfOnly = domain.NewTransportError(domain.ErrCodeUnauthorized, "this test build only writes to yourself", false)
)

// may says whether something may leave this computer for a chat. Everything that others
// could notice goes through here.
func (a *WhatsmeowAdapter) may(chat types.JID) error {
	if !a.IsConnected() {
		return errOffline
	}
	if a.options.SelfOnly && !a.isMe(chat) {
		return errSelfOnly
	}
	return nil
}

func (a *WhatsmeowAdapter) send(ctx context.Context, chat types.JID, msg *waE2E.Message, id string) (whatsmeow.SendResponse, error) {
	if err := a.may(chat); err != nil {
		return whatsmeow.SendResponse{}, err
	}
	extra := whatsmeow.SendRequestExtra{}
	if id != "" {
		extra.ID = id
	}
	resp, err := a.cli.SendMessage(ctx, chat, msg, extra)
	if err != nil {
		return resp, domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("not sent: %v", err), true)
	}
	return resp, nil
}

// NewMessageID makes the name a message will have on WhatsApp.
func (a *WhatsmeowAdapter) NewMessageID() string { return a.cli.GenerateMessageID() }

// own is the address others in a chat know this account by.
func (a *WhatsmeowAdapter) own(chat types.JID) types.JID {
	if _, hidden := a.hidden.Load(chat); hidden && !a.cli.Store.LID.IsEmpty() {
		return a.cli.Store.LID.ToNonAD()
	}
	return a.cli.Store.ID.ToNonAD()
}

// SendMessage sends whatever input holds.
func (a *WhatsmeowAdapter) SendMessage(ctx context.Context, input domain.SendMessageInput, id string) (SendReceipt, error) {
	chat, err := parseNonADJID(input.ChatID)
	if err != nil {
		return SendReceipt{}, err
	}
	if err := a.may(chat); err != nil {
		return SendReceipt{}, err
	}
	body, ci := a.context(ctx, chat, input)
	msg, err := a.build(ctx, input, body, ci)
	if err != nil {
		return SendReceipt{}, err
	}
	if input.ViewOnce {
		if msg, err = asOnce(msg); err != nil {
			return SendReceipt{}, err
		}
	}
	if id == "" || strings.HasPrefix(id, "msg-") {
		id = a.NewMessageID()
	}
	if input.Leaving != nil && !input.Leaving() {
		return SendReceipt{}, context.Canceled
	}
	resp, err := a.send(ctx, chat, msg, id)
	if err != nil {
		return SendReceipt{}, err
	}
	out := SendReceipt{MessageID: id, Timestamp: resp.Timestamp, SenderJID: a.own(chat).String()}
	if !input.ViewOnce && (input.File != nil || input.Raw != nil || input.Poll != nil) {
		out.Raw = keep(msg)
	}
	return out, nil
}

// context says what a message answers and whom it names.
func (a *WhatsmeowAdapter) context(ctx context.Context, chat types.JID, input domain.SendMessageInput) (string, *waE2E.ContextInfo) {
	ci := &waE2E.ContextInfo{}
	used := false
	if q := input.Quoted; q != nil {
		used = true
		ci.StanzaID = proto.String(q.ID)
		from, _ := parseNonADJID(q.ChatID)
		who := q.SenderJID
		if q.FromMe || who == "" {
			who = a.own(from).String()
			if !q.FromMe {
				who = q.SenderID
			}
		}
		ci.Participant = proto.String(who)
		if q.ChatID != input.ChatID {
			ci.RemoteJID = proto.String(q.ChatID)
		}
		// The names in it are the ones saved here. They stay here
		names, who2 := a.callsOf(ctx, from, q.Mentions)
		said := named(q.Body, names)
		var about *waE2E.ContextInfo
		if len(who2) > 0 {
			about = &waE2E.ContextInfo{MentionedJID: who2}
		}
		ci.QuotedMessage = &waE2E.Message{Conversation: proto.String(said)}
		if about != nil {
			ci.QuotedMessage = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(said), ContextInfo: about}}
		}
		if len(q.Raw) > 0 {
			var full waE2E.Message
			if proto.Unmarshal(q.Raw, &full) == nil {
				strip(&full, about)
				if q.EditedAt != "" {
					setWords(&full, said)
				}
				ci.QuotedMessage = &full
			}
		}
	}
	for _, m := range input.Mentions {
		if m.ID == "all" && chat.Server == types.GroupServer {
			used = true
			ci.NonJIDMentions = proto.Uint32(1)
		}
	}
	calls, who := a.callsOf(ctx, chat, input.Mentions)
	used = used || len(who) > 0
	ci.MentionedJID = who
	if input.Forwarded {
		used = true
		ci.IsForwarded, ci.ForwardingScore = proto.Bool(true), proto.Uint32(1)
	}
	if input.DisappearAfter > 0 {
		used = true
		ci.Expiration = proto.Uint32(input.DisappearAfter)
	}
	body := named(input.Body, calls)
	if !used {
		return body, nil
	}
	return body, ci
}

// callsOf says how WhatsApp writes the names in a text, and whom they mean.
func (a *WhatsmeowAdapter) callsOf(ctx context.Context, chat types.JID, all []domain.Mention) (calls map[string]string, who []string) {
	calls = map[string]string{}
	for _, m := range all {
		if m.ID == "all" {
			continue
		}
		jid, err := parseNonADJID(m.ID)
		if m.ID == "me" {
			jid, err = a.own(chat), nil
		}
		if err != nil {
			continue
		}
		// Everybody sees the name they saved. Between two people it is the number, so that an app
		// that doesn't know mentions there still shows something to call
		if _, hidden := a.hidden.Load(chat); hidden && jid.Server == types.DefaultUserServer {
			if lid, err := a.cli.Store.LIDs.GetLIDForPN(ctx, jid); err == nil && !lid.IsEmpty() {
				jid = lid.ToNonAD()
			}
		}
		if _, before := calls[m.Name]; !before {
			calls[m.Name] = jid.User
		}
		who = append(who, jid.String())
	}
	return calls, who
}

// named puts numbers in the place of names: "@Sam Lee" is not Sam with something behind it.
func named(body string, calls map[string]string) string {
	names := slices.SortedFunc(maps.Keys(calls), func(a, b string) int { return len(b) - len(a) })
	var out strings.Builder
	for {
		before, after, found := strings.Cut(body, "@")
		out.WriteString(before)
		if !found {
			return out.String()
		}
		out.WriteByte('@')
		body = after
		for _, name := range names {
			rest, fits := strings.CutPrefix(after, name)
			if next, _ := utf8.DecodeRuneInString(rest); !fits || name == "" || next == '_' || unicode.IsLetter(next) || unicode.IsDigit(next) {
				continue
			}
			out.WriteString(calls[name])
			body = rest
			break
		}
	}
}

// strip takes over a message that had a context of its own, with another one.
func strip(msg *waE2E.Message, ci *waE2E.ContextInfo) {
	switch {
	case msg.ExtendedTextMessage != nil:
		msg.ExtendedTextMessage.ContextInfo = ci
	case msg.ImageMessage != nil:
		msg.ImageMessage.ContextInfo = ci
	case msg.VideoMessage != nil:
		msg.VideoMessage.ContextInfo = ci
	case msg.AudioMessage != nil:
		msg.AudioMessage.ContextInfo = ci
	case msg.DocumentMessage != nil:
		msg.DocumentMessage.ContextInfo = ci
	case msg.StickerMessage != nil:
		msg.StickerMessage.ContextInfo = ci
	}
	msg.MessageContextInfo = nil
}

// setWords changes what a message says, as text or under a file.
func setWords(msg *waE2E.Message, words string) {
	switch {
	case msg.ExtendedTextMessage != nil:
		msg.ExtendedTextMessage.Text = proto.String(words)
	case msg.ImageMessage != nil:
		msg.ImageMessage.Caption = optional(words)
	case msg.VideoMessage != nil:
		msg.VideoMessage.Caption = optional(words)
	case msg.DocumentMessage != nil:
		msg.DocumentMessage.Caption = optional(words)
	}
}

// bare is a photo without what a camera writes into it: the place, the time, the camera.
func bare(photo []byte) []byte {
	if out, ok := media.Bare(photo); ok {
		return out
	}
	if out, _, _, err := media.Jpeg(photo, 0, 92); err == nil && bytes.HasPrefix(photo, []byte{0xFF, 0xD8}) {
		return out
	}
	return photo
}

func mediaType(msg *waE2E.Message) whatsmeow.MediaType {
	switch {
	case msg.VideoMessage != nil:
		return whatsmeow.MediaVideo
	case msg.AudioMessage != nil:
		return whatsmeow.MediaAudio
	case msg.DocumentMessage != nil:
		return whatsmeow.MediaDocument
	}
	return whatsmeow.MediaImage
}

// moveTo gives a message the new place of its file. Everything else about it stays.
func moveTo(msg *waE2E.Message, r whatsmeow.UploadResponse) {
	now := proto.Int64(time.Now().Unix())
	switch {
	case msg.ImageMessage != nil:
		m := msg.ImageMessage
		m.URL, m.DirectPath, m.MediaKey, m.FileEncSHA256, m.FileSHA256, m.FileLength, m.MediaKeyTimestamp = &r.URL, &r.DirectPath, r.MediaKey, r.FileEncSHA256, r.FileSHA256, &r.FileLength, now
	case msg.VideoMessage != nil:
		m := msg.VideoMessage
		m.URL, m.DirectPath, m.MediaKey, m.FileEncSHA256, m.FileSHA256, m.FileLength, m.MediaKeyTimestamp = &r.URL, &r.DirectPath, r.MediaKey, r.FileEncSHA256, r.FileSHA256, &r.FileLength, now
		m.StreamingSidecar = nil // belongs to the old key
	case msg.AudioMessage != nil:
		m := msg.AudioMessage
		m.URL, m.DirectPath, m.MediaKey, m.FileEncSHA256, m.FileSHA256, m.FileLength, m.MediaKeyTimestamp = &r.URL, &r.DirectPath, r.MediaKey, r.FileEncSHA256, r.FileSHA256, &r.FileLength, now
		m.StreamingSidecar = nil
	case msg.DocumentMessage != nil:
		m := msg.DocumentMessage
		m.URL, m.DirectPath, m.MediaKey, m.FileEncSHA256, m.FileSHA256, m.FileLength, m.MediaKeyTimestamp = &r.URL, &r.DirectPath, r.MediaKey, r.FileEncSHA256, r.FileSHA256, &r.FileLength, now
	case msg.StickerMessage != nil:
		m := msg.StickerMessage
		m.URL, m.DirectPath, m.MediaKey, m.FileEncSHA256, m.FileSHA256, m.FileLength, m.MediaKeyTimestamp = &r.URL, &r.DirectPath, r.MediaKey, r.FileEncSHA256, r.FileSHA256, &r.FileLength, now
	}
}

func (a *WhatsmeowAdapter) build(ctx context.Context, input domain.SendMessageInput, body string, ci *waE2E.ContextInfo) (*waE2E.Message, error) {
	if input.Poll != nil {
		choices := 1
		if input.Poll.MultiSelect {
			choices = 0
		}
		msg := a.cli.BuildPollCreation(input.Poll.Question, input.Poll.Options, choices)
		if p := msg.GetPollCreationMessage(); p != nil {
			p.ContextInfo = ci
		}
		return msg, nil
	}
	if input.Raw != nil {
		msg := &waE2E.Message{}
		if err := proto.Unmarshal(input.Raw, msg); err != nil {
			return nil, domain.NewTransportError(domain.ErrCodeStorage, "the file can't be read any more", false)
		}
		strip(msg, ci)
		if len(input.File) > 0 {
			// What was sent from here before stands on the disk as it was picked or recorded
			if v := msg.AudioMessage; v != nil && strings.HasPrefix(v.GetMimetype(), "audio/ogg") && bytes.HasPrefix(input.File, []byte{0x1A, 0x45, 0xDF, 0xA3}) {
				ogg, err := media.OggFromWebm(input.File)
				if err != nil {
					return nil, domain.NewTransportError(domain.ErrCodeValidation, "this recording can't be sent", false)
				}
				input.File = ogg
			}
			if p := msg.ImageMessage; p != nil && p.GetMimetype() == "image/jpeg" && !bytes.HasPrefix(input.File, []byte{0xFF, 0xD8}) {
				if out, _, _, err := media.Jpeg(input.File, 0, 88); err == nil {
					input.File = out
				}
			}
			if msg.ImageMessage != nil {
				input.File = bare(input.File)
			} else if msg.VideoMessage != nil {
				input.File = media.BareVideo(input.File)
			}
			r, err := a.cli.Upload(withProgress(ctx, input.Progress), input.File, mediaType(msg))
			if err != nil {
				return nil, domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("the file wasn't uploaded: %v", err), true)
			}
			moveTo(msg, r)
		}
		if msg.ExtendedTextMessage == nil {
			setWords(msg, body)
		}
		return msg, nil
	}
	if input.File != nil {
		return a.buildFile(ctx, input, body, ci)
	}
	if input.Link != nil {
		return &waE2E.Message{ExtendedTextMessage: a.linked(ctx, body, input.Link, ci)}, nil
	}
	if ci == nil {
		return &waE2E.Message{Conversation: proto.String(body)}, nil
	}
	return &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(body), ContextInfo: ci}}, nil
}

// linked is a text with the preview of its link. The large picture is a file of its own; without it the small one is shown.
func (a *WhatsmeowAdapter) linked(ctx context.Context, body string, link *domain.LinkPreview, ci *waE2E.ContextInfo) *waE2E.ExtendedTextMessage {
	out := &waE2E.ExtendedTextMessage{Text: proto.String(body), MatchedText: proto.String(link.URL), Title: optional(link.Title),
		Description: optional(link.Description), PreviewType: waE2E.ExtendedTextMessage_NONE.Enum(), ContextInfo: ci}
	if link.Video {
		out.PreviewType = waE2E.ExtendedTextMessage_VIDEO.Enum()
	}
	large := media.FromDataURL(link.ThumbURL)
	if len(large) == 0 {
		return out
	}
	if small, _, _, err := media.Jpeg(large, 300, 60); err == nil {
		out.JPEGThumbnail = small
	}
	if link.Width < 300 || a.cli == nil {
		return out
	}
	ctx, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	if up, err := a.cli.Upload(ctx, large, whatsmeow.MediaLinkThumbnail); err == nil {
		out.ThumbnailDirectPath, out.MediaKey, out.MediaKeyTimestamp = &up.DirectPath, up.MediaKey, proto.Int64(time.Now().Unix())
		out.ThumbnailSHA256, out.ThumbnailEncSHA256 = up.FileSHA256, up.FileEncSHA256
		out.ThumbnailWidth, out.ThumbnailHeight = proto.Uint32(uint32(link.Width)), proto.Uint32(uint32(link.Height))
	}
	return out
}

func optional(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func (a *WhatsmeowAdapter) buildFile(ctx context.Context, input domain.SendMessageInput, body string, ci *waE2E.ContextInfo) (*waE2E.Message, error) {
	data := input.File
	up := func(kind whatsmeow.MediaType) (whatsmeow.UploadResponse, error) {
		resp, err := a.cli.Upload(withProgress(ctx, input.Progress), data, kind)
		if err != nil {
			return resp, domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("the file wasn't uploaded: %v", err), true)
		}
		return resp, nil
	}
	if v := input.VoiceNote; v != nil {
		if strings.HasPrefix(v.MimeType, "audio/webm") {
			ogg, err := media.OggFromWebm(data)
			if err != nil {
				return nil, domain.NewTransportError(domain.ErrCodeValidation, "this recording can't be sent", false)
			}
			data = ogg
		}
		r, err := up(whatsmeow.MediaAudio)
		if err != nil {
			return nil, err
		}
		wave := make([]byte, 64)
		for i := range wave {
			if n := len(v.Waveform); n > 0 {
				wave[i] = byte(max(0, min(100, v.Waveform[i*n/len(wave)]*100)))
			}
		}
		return &waE2E.Message{AudioMessage: &waE2E.AudioMessage{
			URL: &r.URL, DirectPath: &r.DirectPath, MediaKey: r.MediaKey, FileEncSHA256: r.FileEncSHA256, FileSHA256: r.FileSHA256, FileLength: &r.FileLength,
			Mimetype: proto.String("audio/ogg; codecs=opus"), Seconds: proto.Uint32(uint32(max(1, (v.DurationMs+500)/1000))), PTT: proto.Bool(true),
			Waveform: wave, ContextInfo: ci,
		}}, nil
	}
	m := input.Media
	mime, _, _ := strings.Cut(m.MimeType, ";")
	kind := m.Kind
	thumb := input.Thumb
	switch kind {
	case "image":
		w, h := media.PictureSize(data)
		if mime != "image/jpeg" && mime != "image/png" && w > 0 {
			if out, _, _, err := media.Jpeg(data, 0, 88); err == nil {
				data, mime = out, "image/jpeg"
			}
		}
		if w > 0 {
			data = bare(data)
		}
		if w == 0 {
			kind = "document" // a photo in a format that phones may not know
		} else {
			m.Width, m.Height = w, h
			thumb, _, _, _ = media.Jpeg(data, 72, 60)
		}
	case "video":
		if mime != "video/mp4" && mime != "video/3gpp" {
			kind = "document"
		} else {
			data = media.BareVideo(data)
		}
		thumb, _, _, _ = media.Jpeg(thumb, 100, 60)
	default:
		thumb, _, _, _ = media.Jpeg(thumb, 480, 70)
	}
	switch kind {
	case "image":
		r, err := up(whatsmeow.MediaImage)
		if err != nil {
			return nil, err
		}
		return &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
			URL: &r.URL, DirectPath: &r.DirectPath, MediaKey: r.MediaKey, FileEncSHA256: r.FileEncSHA256, FileSHA256: r.FileSHA256, FileLength: &r.FileLength,
			Mimetype: &mime, Caption: optional(body), Width: proto.Uint32(uint32(m.Width)), Height: proto.Uint32(uint32(m.Height)), JPEGThumbnail: thumb, ContextInfo: ci,
		}}, nil
	case "video":
		r, err := up(whatsmeow.MediaVideo)
		if err != nil {
			return nil, err
		}
		return &waE2E.Message{VideoMessage: &waE2E.VideoMessage{
			URL: &r.URL, DirectPath: &r.DirectPath, MediaKey: r.MediaKey, FileEncSHA256: r.FileEncSHA256, FileSHA256: r.FileSHA256, FileLength: &r.FileLength,
			Mimetype: &mime, Caption: optional(body), Width: proto.Uint32(uint32(m.Width)), Height: proto.Uint32(uint32(m.Height)), JPEGThumbnail: thumb,
			Seconds: proto.Uint32(uint32(m.DurationMs / 1000)), GifPlayback: proto.Bool(m.Gif), ContextInfo: ci,
		}}, nil
	case "sticker":
		if mime != "image/webp" || len(data) < 12 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
			return nil, domain.NewTransportError(domain.ErrCodeValidation, "a sticker has to be a WebP picture", false)
		}
		r, err := up(whatsmeow.MediaImage)
		if err != nil {
			return nil, err
		}
		sticker := &waE2E.StickerMessage{
			URL: &r.URL, DirectPath: &r.DirectPath, MediaKey: r.MediaKey, FileEncSHA256: r.FileEncSHA256, FileSHA256: r.FileSHA256, FileLength: &r.FileLength,
			Mimetype: &mime, Width: proto.Uint32(uint32(m.Width)), Height: proto.Uint32(uint32(m.Height)), ContextInfo: ci,
		}
		if len(input.Sound) > 0 {
			if s, err := a.cli.Upload(ctx, input.Sound, whatsmeow.MediaAudio); err == nil {
				sticker.Audio = &waE2E.StickerMessage_AudioMessage{AudioMessage: &waE2E.AudioMessage{
					URL: &s.URL, DirectPath: &s.DirectPath, MediaKey: s.MediaKey, FileEncSHA256: s.FileEncSHA256, FileSHA256: s.FileSHA256, FileLength: &s.FileLength,
					Mimetype: &input.SoundMime,
				}}
			}
		}
		return &waE2E.Message{StickerMessage: sticker}, nil
	case "audio":
		// Phones play these as audio. Such a message has no words and no name: with words it stays a file
		as := media.PhoneAudio(data, mime)
		if as == "" || body != "" {
			break
		}
		r, err := up(whatsmeow.MediaAudio)
		if err != nil {
			return nil, err
		}
		return &waE2E.Message{AudioMessage: &waE2E.AudioMessage{
			URL: &r.URL, DirectPath: &r.DirectPath, MediaKey: r.MediaKey, FileEncSHA256: r.FileEncSHA256, FileSHA256: r.FileSHA256, FileLength: &r.FileLength,
			Mimetype: &as, Seconds: proto.Uint32(uint32((m.DurationMs + 500) / 1000)), ContextInfo: ci,
		}}, nil
	}
	r, err := up(whatsmeow.MediaDocument)
	if err != nil {
		return nil, err
	}
	if mime == "" {
		mime = "application/octet-stream"
	}
	name := m.FileName
	if name == "" {
		name = "File"
	}
	doc := &waE2E.DocumentMessage{
		URL: &r.URL, DirectPath: &r.DirectPath, MediaKey: r.MediaKey, FileEncSHA256: r.FileEncSHA256, FileSHA256: r.FileSHA256, FileLength: &r.FileLength,
		Mimetype: &mime, FileName: &name, Title: &name, Caption: optional(body), JPEGThumbnail: thumb, ContextInfo: ci,
	}
	if m.PageCount > 0 {
		doc.PageCount = proto.Uint32(uint32(m.PageCount))
	}
	return &waE2E.Message{DocumentMessage: doc}, nil
}

// --- About a message that is there ---

func (a *WhatsmeowAdapter) target(chatID, senderID string, fromMe bool) (chat, sender types.JID, err error) {
	if chat, err = parseNonADJID(chatID); err != nil {
		return
	}
	if fromMe {
		return chat, a.own(chat), nil
	}
	if senderID == "" {
		return chat, chat, nil
	}
	sender, err = parseNonADJID(senderID)
	return
}

// EditMessage says when WhatsApp took the change, by its own clock.
func (a *WhatsmeowAdapter) EditMessage(ctx context.Context, chatID, id, newText string, mentions []domain.Mention) (time.Time, error) {
	chat, err := parseNonADJID(chatID)
	if err != nil {
		return time.Time{}, err
	}
	msg, err := a.edited(ctx, chat, domain.SendMessageInput{ChatID: chatID, Body: newText, Mentions: mentions})
	if err != nil {
		return time.Time{}, err
	}
	resp, err := a.send(ctx, chat, a.cli.BuildEdit(chat, id, msg), "")
	return resp.Timestamp, err
}

// edited is what a changed message says now, with whom it names.
func (a *WhatsmeowAdapter) edited(ctx context.Context, chat types.JID, input domain.SendMessageInput) (*waE2E.Message, error) {
	body, ci := a.context(ctx, chat, input)
	return a.build(ctx, input, body, ci)
}

// EditCaption changes the words under a photo, a video or a file: the same message goes out with others.
func (a *WhatsmeowAdapter) EditCaption(ctx context.Context, chatID, id string, raw []byte, caption string, mentions []domain.Mention) (time.Time, error) {
	chat, err := parseNonADJID(chatID)
	if err != nil {
		return time.Time{}, err
	}
	if len(raw) == 0 {
		return time.Time{}, domain.NewTransportError(domain.ErrCodeValidation, "this can't be changed here", false)
	}
	msg, err := a.edited(ctx, chat, domain.SendMessageInput{ChatID: chatID, Raw: raw, Body: caption, Mentions: mentions})
	if err != nil {
		return time.Time{}, err
	}
	resp, err := a.send(ctx, chat, a.cli.BuildEdit(chat, id, msg), "")
	return resp.Timestamp, err
}

func (a *WhatsmeowAdapter) DeleteMessage(ctx context.Context, chatID, id string) error {
	chat, err := parseNonADJID(chatID)
	if err != nil {
		return err
	}
	_, err = a.send(ctx, chat, a.cli.BuildRevoke(chat, types.EmptyJID, id), "")
	return err
}

func (a *WhatsmeowAdapter) SendReaction(ctx context.Context, chatID, senderID string, fromMe bool, id, emoji string) error {
	chat, sender, err := a.target(chatID, senderID, fromMe)
	if err != nil {
		return err
	}
	_, err = a.send(ctx, chat, a.cli.BuildReaction(chat, sender, id, emoji), "")
	return err
}

func (a *WhatsmeowAdapter) VotePoll(ctx context.Context, chatID, senderID string, fromMe bool, id string, options []string) error {
	chat, sender, err := a.target(chatID, senderID, fromMe)
	if err != nil {
		return err
	}
	info := &types.MessageInfo{ID: id, MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsFromMe: fromMe, IsGroup: chat.Server == types.GroupServer}}
	vote, err := a.cli.BuildPollVote(ctx, info, options)
	if err != nil {
		return domain.NewTransportError(domain.ErrCodeInternal, "this poll can't be voted on here", false)
	}
	_, err = a.send(ctx, chat, vote, "")
	return err
}

// PinMessage pins a message for everybody in the chat, for a week as the phone suggests.
// pinFor is how long a message pinned here stays pinned, for everybody in the chat.
const pinFor = 7 * 24 * time.Hour

func (a *WhatsmeowAdapter) PinMessage(ctx context.Context, chatID, senderID string, fromMe bool, id string, pinned bool) error {
	chat, sender, err := a.target(chatID, senderID, fromMe)
	if err != nil {
		return err
	}
	kind, long := waE2E.PinInChatMessage_PIN_FOR_ALL, uint32(pinFor/time.Second)
	if !pinned {
		kind, long = waE2E.PinInChatMessage_UNPIN_FOR_ALL, 0
	}
	_, err = a.send(ctx, chat, &waE2E.Message{
		PinInChatMessage:   &waE2E.PinInChatMessage{Key: a.cli.BuildMessageKey(chat, sender, id), Type: kind.Enum(), SenderTimestampMS: proto.Int64(time.Now().UnixMilli())},
		MessageContextInfo: &waE2E.MessageContextInfo{MessageAddOnDurationInSecs: proto.Uint32(long)},
	}, "")
	return err
}

// reach is where WhatsApp takes signals for a chat. Messages go to somebody's hidden id, not to
// their number (whatsmeow does that by itself), and "typing" sent to the number is lost without a word.
func (a *WhatsmeowAdapter) reach(ctx context.Context, chat types.JID) types.JID {
	if chat.Server != types.DefaultUserServer {
		return chat
	}
	if lid, err := a.cli.Store.LIDs.GetLIDForPN(ctx, chat); err == nil && !lid.IsEmpty() {
		return lid.ToNonAD()
	}
	return chat
}

func (a *WhatsmeowAdapter) SendPresence(ctx context.Context, chatID string, state domain.OutboundPresenceState) error {
	if a.options.Hidden() {
		return nil
	}
	chat, err := parseNonADJID(chatID)
	if err != nil {
		return err
	}
	if err := a.may(chat); err != nil {
		return err
	}
	kind, how := types.ChatPresencePaused, types.ChatPresenceMediaText
	if state != domain.OutboundPresencePaused {
		kind = types.ChatPresenceComposing
	}
	if state == domain.OutboundPresenceRecording {
		how = types.ChatPresenceMediaAudio
	}
	return a.cli.SendChatPresence(ctx, a.reach(ctx, chat), kind, how)
}

// MarkRead tells the senders. In quiet mode nobody is told.
func (a *WhatsmeowAdapter) MarkRead(ctx context.Context, chatID string, unread []store.Unread) error {
	if a.options.Quiet() || len(unread) == 0 {
		return nil
	}
	chat, err := parseNonADJID(chatID)
	if err != nil {
		return err
	}
	if err := a.may(chat); err != nil {
		return err
	}
	bySender := map[string][]types.MessageID{}
	for _, u := range unread {
		bySender[u.SenderJID] = append(bySender[u.SenderJID], u.ID)
	}
	for who, ids := range bySender {
		to, sender := chat, types.EmptyJID
		if from, err := parseNonADJID(who); err == nil {
			if chat.Server == types.GroupServer {
				sender = from
			} else {
				to = from // back to the address it came from
			}
		} else if chat.Server == types.GroupServer {
			continue
		}
		if err := a.cli.MarkRead(ctx, ids, time.Now(), to, sender); err != nil {
			return err
		}
	}
	return nil
}

// MarkPlayed tells the sender that a voice message was listened to. In quiet mode nobody is told.
func (a *WhatsmeowAdapter) MarkPlayed(ctx context.Context, chatID, senderID, id string) error {
	if a.options.Quiet() {
		return nil
	}
	chat, sender, err := a.target(chatID, senderID, false)
	if err != nil {
		return err
	}
	if err := a.may(chat); err != nil {
		return err
	}
	if chat.Server != types.GroupServer {
		if !sender.IsEmpty() {
			chat = sender // back to the address it came from
		}
		sender = types.EmptyJID
	}
	// Whoever turned read receipts off on the phone only tells their own devices
	kind := types.ReceiptTypePlayed
	if a.cli.GetPrivacySettings(ctx).ReadReceipts == types.PrivacySettingNone {
		kind = types.ReceiptTypePlayedSelf
	}
	return a.cli.MarkRead(ctx, []types.MessageID{id}, time.Now(), chat, sender, kind)
}

// --- About a chat: these reach the person's own other devices, nobody else ---

// ChatSetting is one thing that is set on a chat.
type ChatSetting struct {
	Pinned, Archived, Muted, Read *bool
	MutedUntil                    *time.Time
	Deleted                       bool
	// The last message, by which the other devices know how far this goes
	Last *domain.MessageRecord
}

func (a *WhatsmeowAdapter) SetChat(ctx context.Context, chatID string, set ChatSetting) error {
	chat, err := parseNonADJID(chatID)
	if err != nil {
		return err
	}
	if a.options.SelfOnly {
		return nil // stays on this computer
	}
	if !a.IsConnected() {
		return errOffline
	}
	at, key := time.Time{}, (*waCommon.MessageKey)(nil)
	if m := set.Last; m != nil {
		at, _ = time.Parse(domain.TimestampLayout, m.CreatedAt)
		_, sender, err := a.target(chatID, m.SenderJID, m.FromMe)
		if err == nil {
			key = a.cli.BuildMessageKey(chat, sender, m.ID)
		}
	}
	var patches []appstate.PatchInfo
	if set.Pinned != nil {
		patches = append(patches, appstate.BuildPin(chat, *set.Pinned))
	}
	if set.Archived != nil {
		patches = append(patches, appstate.BuildArchive(chat, *set.Archived, at, key))
	}
	if set.Muted != nil {
		var end *int64
		if set.MutedUntil != nil {
			ms := set.MutedUntil.UnixMilli()
			end = &ms
		}
		patches = append(patches, appstate.BuildMuteAbs(chat, *set.Muted, end))
	}
	if set.Read != nil {
		patches = append(patches, appstate.BuildMarkChatAsRead(chat, *set.Read, at, key))
	}
	if set.Deleted {
		patches = append(patches, appstate.BuildDeleteChat(chat, at, key, true))
	}
	for _, p := range patches {
		if err := a.cli.SendAppState(ctx, p); err != nil {
			return domain.NewTransportError(domain.ErrCodeInternal, "your phone didn't take the change", true)
		}
	}
	return nil
}

func (a *WhatsmeowAdapter) Star(ctx context.Context, chatID, senderID string, fromMe bool, id string, starred bool) error {
	if a.options.SelfOnly {
		return nil
	}
	chat, sender, err := a.target(chatID, senderID, fromMe)
	if err != nil {
		return err
	}
	if !a.IsConnected() {
		return errOffline
	}
	return a.cli.SendAppState(ctx, appstate.BuildStar(chat, sender, id, fromMe, starred))
}

func (a *WhatsmeowAdapter) Block(ctx context.Context, id string, blocked bool) error {
	jid, err := parseNonADJID(id)
	if err != nil {
		return err
	}
	if err := a.may(jid); err != nil {
		return err
	}
	action := events.BlocklistChangeActionUnblock
	if blocked {
		action = events.BlocklistChangeActionBlock
	}
	_, err = a.cli.UpdateBlocklist(ctx, jid, action, "")
	return err
}

func (a *WhatsmeowAdapter) Leave(ctx context.Context, id string) error {
	jid, err := parseNonADJID(id)
	if err != nil {
		return err
	}
	if err := a.may(jid); err != nil {
		return err
	}
	return a.cli.LeaveGroup(ctx, jid)
}

// SetMember makes somebody an admin or not, or takes them out of the group.
func (a *WhatsmeowAdapter) SetMember(ctx context.Context, group, person string, role *string) error {
	jid, err := parseNonADJID(group)
	if err != nil {
		return err
	}
	if err := a.may(jid); err != nil {
		return err
	}
	who, err := parseNonADJID(person)
	if err != nil {
		return err
	}
	change := whatsmeow.ParticipantChangeRemove
	if role != nil {
		change = whatsmeow.ParticipantChangeDemote
		if *role == "admin" {
			change = whatsmeow.ParticipantChangePromote
		}
	}
	_, err = a.cli.UpdateGroupParticipants(ctx, jid, []types.JID{who}, change)
	return err
}

// --- Files ---

// fetch gets a file and checks it. What doesn't match what was sent is never kept.
func (a *WhatsmeowAdapter) fetch(ctx context.Context, msg *waE2E.Message) ([]byte, error) {
	if text := msg.GetExtendedTextMessage(); text != nil { // the picture of its link
		data, err := a.cli.DownloadThumbnail(ctx, text)
		return data, fileError(err)
	}
	data, err := a.cli.DownloadAny(ctx, msg)
	return data, fileError(err)
}

func fileError(err error) error {
	for _, bad := range []error{whatsmeow.ErrInvalidMediaEncSHA256, whatsmeow.ErrInvalidMediaSHA256, whatsmeow.ErrInvalidMediaHMAC, whatsmeow.ErrInvalidUnencryptedMediaSHA256, whatsmeow.ErrTooShortFile} {
		if errors.Is(err, bad) {
			return domain.NewTransportError(domain.ErrCodeNotFound, "WhatsApp doesn’t have the right file for this message any more", false)
		}
	}
	return err
}

// Download loads a message's file. When it is no longer on WhatsApp's servers, the phone is asked for it again.
func (a *WhatsmeowAdapter) Download(ctx context.Context, m domain.MessageRecord, raw []byte) ([]byte, error) {
	if !a.IsConnected() {
		return nil, errOffline
	}
	var msg waE2E.Message
	if err := proto.Unmarshal(raw, &msg); err != nil {
		return nil, err
	}
	data, err := a.fetch(ctx, &msg)
	if !noLonger(err) {
		return data, err
	}
	gone := domain.NewTransportError(domain.ErrCodeNotFound, "this file is no longer on your phone", false)
	if strings.HasSuffix(m.ChatID, "@"+types.NewsletterServer) {
		return nil, domain.NewTransportError(domain.ErrCodeNotFound, "this file is no longer in the channel", false) // the phone has no copy to give
	}
	var key []byte
	var move func(path string)
	switch {
	case msg.ImageMessage != nil:
		key, move = msg.ImageMessage.MediaKey, func(p string) { msg.ImageMessage.DirectPath, msg.ImageMessage.URL = &p, nil }
	case msg.VideoMessage != nil:
		key, move = msg.VideoMessage.MediaKey, func(p string) { msg.VideoMessage.DirectPath, msg.VideoMessage.URL = &p, nil }
	case msg.AudioMessage != nil:
		key, move = msg.AudioMessage.MediaKey, func(p string) { msg.AudioMessage.DirectPath, msg.AudioMessage.URL = &p, nil }
	case msg.DocumentMessage != nil:
		key, move = msg.DocumentMessage.MediaKey, func(p string) { msg.DocumentMessage.DirectPath, msg.DocumentMessage.URL = &p, nil }
	case msg.StickerMessage != nil:
		key, move = msg.StickerMessage.MediaKey, func(p string) { msg.StickerMessage.DirectPath, msg.StickerMessage.URL = &p, nil }
	default:
		return nil, gone
	}
	chat, sender, err := a.target(m.ChatID, m.SenderJID, m.FromMe)
	if err != nil {
		return nil, err
	}
	// A sharper copy is asked for under its own id
	if m.Media != nil {
		if _, id, ok := strings.Cut(m.Media.FullURL, "&copy="); ok {
			m.ID = id
		}
	}
	answer := make(chan *events.MediaRetry, 1)
	a.retries.Store(m.ID, answer)
	defer a.retries.Delete(m.ID)
	info := &types.MessageInfo{ID: m.ID, MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsFromMe: m.FromMe, IsGroup: chat.Server == types.GroupServer}}
	if err := a.cli.SendMediaRetryReceipt(ctx, info, key); err != nil {
		return nil, err
	}
	select {
	case evt := <-answer:
		again, err := whatsmeow.DecryptMediaRetryNotification(evt, key)
		if err != nil || again.GetResult() != waMmsRetry.MediaRetryNotification_SUCCESS {
			return nil, gone
		}
		move(again.GetDirectPath())
		return a.fetch(ctx, &msg)
	case <-time.After(20 * time.Second):
		return nil, domain.NewTransportError(domain.ErrCodeTimeout, "your phone didn't send the file. Is it online?", true)
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
