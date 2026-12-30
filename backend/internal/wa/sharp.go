package wa

import (
	"google.golang.org/protobuf/proto"

	"go.mau.fi/whatsmeow/proto/waE2E"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

// copyOf says which message this is only another copy of. A photo or video in HD comes twice: first a smaller one, as a
// message of its own, then the sharp one. Other copies are for devices that play another kind of video.
func copyOf(msg, inner *waE2E.Message) (id string, sharper bool) {
	link := msg.GetMessageContextInfo().GetMessageAssociation()
	if link.GetParentMessageKey().GetID() == "" {
		link = inner.GetMessageContextInfo().GetMessageAssociation()
	}
	switch link.GetAssociationType() {
	case waE2E.MessageAssociation_HD_IMAGE_DUAL_UPLOAD, waE2E.MessageAssociation_HD_VIDEO_DUAL_UPLOAD:
		sharper = true
	case waE2E.MessageAssociation_HEVC_VIDEO_DUAL_UPLOAD, waE2E.MessageAssociation_AV1_VIDEO_DUAL_UPLOAD,
		waE2E.MessageAssociation_STREAMED_HD_VIDEO_DUAL_UPLOAD, waE2E.MessageAssociation_STREAMED_HEVC_VIDEO_DUAL_UPLOAD,
		waE2E.MessageAssociation_ORIGINAL_VIDEO_DUAL_UPLOAD, waE2E.MessageAssociation_ORIGINAL_IMAGE_DUAL_UPLOAD,
		waE2E.MessageAssociation_AVIF_IMAGE_DUAL_UPLOAD:
	default:
		return "", false
	}
	return link.GetParentMessageKey().GetID(), sharper
}

// withSharper puts the file of the sharp copy into the message it belongs to. Its words, and what it answers, stay.
func withSharper(of, sharp domain.MessageRecord) (domain.MessageRecord, bool) {
	var was, now waE2E.Message
	if of.Media == nil || sharp.Media == nil || proto.Unmarshal(of.Raw, &was) != nil || proto.Unmarshal(sharp.Raw, &now) != nil {
		return of, false
	}
	switch {
	case was.GetImageMessage() != nil && now.GetImageMessage() != nil:
		m, old := now.ImageMessage, was.ImageMessage
		m.Caption, m.ContextInfo = old.Caption, old.ContextInfo
		if len(m.JPEGThumbnail) == 0 {
			m.JPEGThumbnail = old.JPEGThumbnail
		}
		was.ImageMessage = m
	case was.GetVideoMessage() != nil && now.GetVideoMessage() != nil:
		m, old := now.VideoMessage, was.VideoMessage
		m.Caption, m.ContextInfo = old.Caption, old.ContextInfo
		if len(m.JPEGThumbnail) == 0 {
			m.JPEGThumbnail = old.JPEGThumbnail
		}
		was.VideoMessage = m
	default:
		return of, false
	}
	media := *of.Media
	media.MimeType, media.SizeBytes = sharp.Media.MimeType, sharp.Media.SizeBytes
	media.Width, media.Height = sharp.Media.Width, sharp.Media.Height
	// Another address: the window keeps what it loaded from the old one
	media.FullURL += "&copy=" + sharp.ID
	of.Media, of.Raw = &media, keep(&was)
	return of, true
}

// sameSource is whether a copy comes from whoever sent the message: nobody changes somebody else's photo.
func (a *managedAccount) sameSource(of, copied domain.MessageRecord) bool {
	return of.FromMe == copied.FromMe && a.now(of.SenderID) == a.now(copied.SenderID) && a.now(of.ChatID) == a.now(copied.ChatID)
}

// takeCopy puts a copy into its message. done is false when that message isn't here, and the copy has to stand alone.
func (m *Manager) takeCopy(acc *managedAccount, copied domain.MessageRecord) (done bool, err error) {
	of, err := acc.store.GetMessage(copied.CopyOf)
	if store.MayPass(err) {
		return false, err
	}
	if err != nil || isLine(of) || !acc.sameSource(of, copied) {
		return false, nil
	}
	if of.Deleted || !copied.Sharper {
		return true, nil
	}
	of.Raw = acc.store.Raw(of.ID)
	if of.Media != nil && of.Media.SizeBytes == copied.Media.SizeBytes && of.Media.Width == copied.Media.Width {
		return true, nil // it was here before
	}
	sharp, ok := withSharper(of, copied)
	if !ok {
		return false, nil
	}
	if err := acc.store.SetMedia(of.ID, *sharp.Media, sharp.Raw); err != nil {
		if store.MayPass(err) {
			return false, err
		}
		return false, nil
	}
	m.dropFiles(acc)
	if now, err := acc.store.GetMessage(of.ID); err == nil {
		now = acc.withQuotes([]domain.MessageRecord{now})[0]
		m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: now.AccountID, ChatID: now.ChatID, Message: &now})
	}
	return true, nil
}

// takeCopies does the same for a piece of history, where both can be in it. It gives back what stays a message.
func (m *Manager) takeCopies(acc *managedAccount, all []domain.MessageRecord) (left, alone, gone []domain.MessageRecord) {
	at := map[string]int{}
	for _, msg := range all {
		if msg.CopyOf == "" {
			at[msg.ID] = len(left)
			left = append(left, msg)
		}
	}
	for _, msg := range all {
		if msg.CopyOf == "" {
			continue
		}
		done, _ := m.takeCopy(acc, msg)
		if i, there := at[msg.CopyOf]; !done && there && !acc.store.HasMessage(msg.CopyOf) && acc.sameSource(left[i], msg) {
			done = left[i].Deleted || !msg.Sharper
			if !done {
				left[i], done = withSharper(left[i], msg)
			}
		}
		if done {
			gone = append(gone, msg)
		} else {
			alone = append(alone, msg)
		}
	}
	return append(left, alone...), alone, gone
}
