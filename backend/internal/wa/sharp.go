package wa

import (
	"context"
	"errors"
	"strings"
	"time"

	"google.golang.org/protobuf/proto"

	"go.mau.fi/whatsmeow/proto/waE2E"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

// copyOf says which message this is only another copy of. A photo or video in HD comes twice: first a smaller one, as a
// message of its own, then the sharp one. Other copies are for devices that play another kind of video. What says so can
// be on any of the wrappings.
func copyOf(wraps ...*waE2E.Message) (id string, sharper bool) {
	var link *waE2E.MessageAssociation
	for _, w := range wraps {
		if link = w.GetMessageContextInfo().GetMessageAssociation(); link.GetParentMessageKey().GetID() != "" {
			break
		}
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
	media.FullURL, _, _ = strings.Cut(media.FullURL, "&copy=")
	media.FullURL += "&copy=" + sharp.ID
	of.Small = &domain.SmallFile{Media: *of.Media, Raw: of.Raw}
	of.Media, of.Raw = &media, keep(&was)
	return of, true
}

// sameSource is whether a copy comes from whoever sent the message: nobody changes somebody else's photo.
func (a *managedAccount) sameSource(of, copied domain.MessageRecord) bool {
	// Their number may have become known between the two, but not another address
	who := a.now(of.SenderID) == a.now(copied.SenderID) || of.SenderJID != "" && of.SenderJID == copied.SenderJID
	return who && of.FromMe == copied.FromMe && a.now(of.ChatID) == a.now(copied.ChatID)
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
	loading := false
	defer func() {
		if done && !loading {
			_ = acc.store.DropCopy(copied.ID)
		}
	}()
	if of.Deleted {
		return true, nil
	}
	if of.ViewOnce != "" {
		return true, nil // nothing of it is shown here
	}
	if of.Kind != copied.Kind || copied.ViewOnce != "" {
		return false, nil
	}
	if !copied.Sharper || sameFile(of, copied) {
		return true, nil
	}
	has := acc.loaded(copied.ID)
	if has == "" && acc.loaded(of.ID) != "" {
		// What can be seen here stays until the better one is here too. WhatsApp doesn't send that again
		if err := acc.store.PutCopy(copied); err != nil {
			return false, err
		}
		loading = true
		go m.loadSharper(acc, copied)
		return true, nil
	}
	return m.swap(acc, of, copied, has)
}

func sameFile(of, copied domain.MessageRecord) bool {
	return of.Media != nil && copied.Media != nil && of.Media.SizeBytes == copied.Media.SizeBytes && of.Media.Width == copied.Media.Width
}

// loaded is the hash of a message's file when that is on this computer.
func (a *managedAccount) loaded(id string) string {
	f, err := a.store.MessageFile(id)
	if err != nil {
		return ""
	}
	if _, err := a.media.FindByHash(f.SHA256); err != nil {
		return ""
	}
	return f.SHA256
}

// swap gives a message the sharper file, which is here already when it has a hash.
func (m *Manager) swap(acc *managedAccount, of, copied domain.MessageRecord, sha string) (done bool, err error) {
	of.Raw = acc.store.Raw(of.ID)
	sharp, ok := withSharper(of, copied)
	if !ok {
		return false, nil
	}
	if err := acc.store.SetMedia(of.ID, *sharp.Media, sharp.Raw, sha); err != nil {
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

// loadSharper gets the file that replaces one that is here. If it can't be had now, it is tried again at the next connection.
func (m *Manager) loadSharper(acc *managedAccount, copied domain.MessageRecord) {
	first, done := m.once(context.Background(), "sharper "+acc.snapshot().ID+" "+copied.CopyOf)
	if !first {
		return
	}
	defer done()
	acc.sharper.Lock() // one after the other: they can be large
	defer acc.sharper.Unlock()
	phone := acc.phone()
	if phone == nil {
		return
	}
	ctx, stop := context.WithTimeout(context.Background(), fileTime(copied.Media.SizeBytes))
	data, err := phone.Download(ctx, copied, copied.Raw)
	stop()
	if !acc.begin() {
		return
	}
	defer acc.work.Done()
	if err != nil {
		var said *domain.TransportError
		if errors.As(err, &said) && said.Code == domain.ErrCodeNotFound {
			_ = acc.store.MissedCopy(copied.ID)
		}
		return
	}
	sha, err := acc.takeIn(data, copied.Media.MimeType)
	switch {
	case sha == "":
		return // no room: at the next connection, not every few seconds, since it is loaded again for that
	case err != nil:
		acc.waitForRoom(func() { m.putSharper(acc, copied, sha) })
	default:
		m.putSharper(acc, copied, sha)
	}
}

// putSharper gives the message its sharper file, now or once that can be written down.
func (m *Manager) putSharper(acc *managedAccount, copied domain.MessageRecord, sha string) {
	if _, err := acc.media.FindByHash(sha); err != nil {
		return // it waited too long, and is loaded again at the next connection
	}
	of, err := acc.store.GetMessage(copied.CopyOf)
	if err == nil && !of.Deleted && !sameFile(of, copied) {
		_, err = m.swap(acc, of, copied, sha)
	}
	if store.MayPass(err) {
		acc.waitForRoom(func() { m.putSharper(acc, copied, sha) })
		return
	}
	_ = acc.store.DropCopy(copied.ID)
	_ = acc.store.Leave(sha) // goes if no message took it
	m.dropFiles(acc)
}

// takeIn keeps a file that no message has yet. If none ever has it, it goes again. With a hash and an error,
// it is on the disk but not noted.
func (a *managedAccount) takeIn(data []byte, mime string) (sha string, err error) {
	a.dropping.Lock()
	defer a.dropping.Unlock()
	blob, err := a.media.PutBytes(data, mime, "")
	if err != nil {
		return "", err
	}
	a.handed.Store(blob.SHA256, time.Now())
	return blob.SHA256, a.store.Leave(blob.SHA256)
}

// takeCopies does the same for a piece of history, where both can be in it. It gives back what stays a message.
func (m *Manager) takeCopies(acc *managedAccount, all []domain.MessageRecord) (left, alone, gone []domain.MessageRecord, err error) {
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
		done, err := m.takeCopy(acc, msg)
		if err != nil {
			return nil, nil, nil, err
		}
		if i, there := at[msg.CopyOf]; !done && there && !acc.store.HasMessage(msg.CopyOf) &&
			acc.sameSource(left[i], msg) && (left[i].Deleted || left[i].Kind == msg.Kind) && acc.loaded(msg.ID) == "" {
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
	return append(left, alone...), alone, gone, nil
}
