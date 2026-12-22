package wa

import (
	"context"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

// --- From WhatsApp ---

func (a *WhatsmeowAdapter) handleStatus(ctx context.Context, evt *events.Message) {
	msg := evt.UnwrapRaw().Message
	if pm := msg.GetProtocolMessage(); pm != nil {
		if pm.GetType() == waE2E.ProtocolMessage_REVOKE && a.callbacks.OnStatusGone != nil {
			a.callbacks.OnStatusGone(pm.GetKey().GetID())
		}
		return
	}
	if p, ok := a.status(ctx, evt, msg); ok && a.callbacks.OnStatus != nil {
		a.callbacks.OnStatus([]domain.StatusPost{p})
	}
}

func (a *WhatsmeowAdapter) status(ctx context.Context, evt *events.Message, msg *waE2E.Message) (domain.StatusPost, bool) {
	rec, ok := a.record(ctx, evt, msg)
	switch rec.Kind {
	case domain.MessageKindText, domain.MessageKindImage, domain.MessageKindVideo, domain.MessageKindVoice, domain.MessageKindAudio:
	default:
		return domain.StatusPost{}, false // nothing that can be shown
	}
	if !ok || evt.IsViewOnce {
		return domain.StatusPost{}, false
	}
	rec.ChatID, rec.Quoted, rec.ReplyToMessageID = store.StatusChat, nil, ""
	p := domain.StatusPost{MessageRecord: rec}
	if t := msg.GetExtendedTextMessage(); t != nil {
		p.Raw = keep(msg)
		if t.BackgroundArgb != nil {
			p.Background = fmt.Sprintf("#%06x", t.GetBackgroundArgb()&0xffffff)
		}
	}
	return p, true
}

func (a *WhatsmeowAdapter) oldStatuses(ctx context.Context, data *waHistorySync.HistorySync) {
	var out []domain.StatusPost
	for _, wm := range data.GetStatusV3Messages() {
		evt, err := a.cli.ParseWebMessage(types.StatusBroadcastJID, wm)
		if err != nil || evt.Message == nil {
			continue
		}
		if p, ok := a.status(ctx, evt, evt.UnwrapRaw().Message); ok {
			out = append(out, p)
		}
	}
	if len(out) > 0 && a.callbacks.OnStatus != nil {
		a.callbacks.OnStatus(out)
	}
}

func (a *WhatsmeowAdapter) statusReceipt(ctx context.Context, evt *events.Receipt) {
	if a.callbacks.OnStatusSeen == nil {
		return
	}
	switch evt.Type {
	case types.ReceiptTypeRead, types.ReceiptTypeReadSelf, types.ReceiptTypePlayed, types.ReceiptTypePlayedSelf:
	default:
		return
	}
	if evt.IsFromMe || a.isMe(evt.Sender) {
		a.callbacks.OnStatusSeen(evt.MessageIDs, nil)
		return
	}
	who := a.known(ctx, evt.Sender, evt.SenderAlt)
	a.callbacks.OnStatusSeen(evt.MessageIDs, &domain.StatusViewer{ID: who.String(), Name: a.name(ctx, who, ""), AvatarURL: a.avatar(who), At: domain.FormatTimestamp(evt.Timestamp)})
}

// SeeStatus tells somebody that their status was watched, unless reading is kept quiet.
func (a *WhatsmeowAdapter) SeeStatus(ctx context.Context, p domain.StatusPost) error {
	if a.options.Quiet() || p.FromMe {
		return nil
	}
	who, err := parseNonADJID(p.Sender())
	if err != nil {
		return err
	}
	if err := a.may(who); err != nil {
		return err
	}
	return a.cli.MarkRead(ctx, []types.MessageID{p.ID}, time.Now(), types.StatusBroadcastJID, who)
}

// audience makes sure that a status reaches nobody the phone's privacy setting leaves out.
func (a *WhatsmeowAdapter) audience(ctx context.Context) error {
	set, err := a.cli.GetStatusPrivacy(ctx)
	if err != nil || len(set) == 0 {
		return domain.NewTransportError(domain.ErrCodeInternal, "Your phone’s status privacy couldn’t be read, so nothing was posted. Try again.", true)
	}
	contacts, err := a.cli.Store.Contacts.GetAllContacts(ctx)
	if err != nil {
		return err
	}
	return mayPost(set[0], contacts, func(jid types.JID) types.JID {
		other := types.EmptyJID
		if jid.Server == types.HiddenUserServer {
			other, _ = a.cli.Store.LIDs.GetPNForLID(ctx, jid)
		} else {
			other, _ = a.cli.Store.LIDs.GetLIDForPN(ctx, jid)
		}
		return other.ToNonAD()
	})
}

// mayPost checks what the library is going to do: it compares addresses letter by letter, but a
// person has two of them. When in doubt nothing is posted.
func mayPost(rule types.StatusPrivacy, contacts map[types.JID]types.ContactInfo, other func(types.JID) types.JID) error {
	refuse := func(why string) error { return domain.NewTransportError(domain.ErrCodeValidation, why, false) }
	const nobody = "Your phone’s status privacy names nobody who may see this."
	left := map[types.JID]bool{} // who gets it, as the library sees it
	for jid, c := range contacts {
		if c.FullName != "" {
			left[jid] = true
		}
	}
	switch rule.Type {
	case types.StatusPrivacyTypeWhitelist:
		if len(rule.List) == 0 {
			return refuse(nobody)
		}
		return nil
	case types.StatusPrivacyTypeContacts:
	case types.StatusPrivacyTypeBlacklist:
		for _, jid := range rule.List {
			delete(left, jid)
		}
		for _, jid := range rule.List {
			also := other(jid)
			if left[also] {
				return refuse("Somebody you hide your status from would have seen this, so nothing was posted. Post this one on your phone.")
			}
			if also.IsEmpty() && contacts[jid].FullName == "" {
				return refuse("Somebody you hide your status from isn’t known to this computer yet, so nothing was posted. Post this one on your phone.")
			}
		}
	default:
		return refuse("Lanner doesn’t know your phone’s status privacy setting. Post this one on your phone.")
	}
	if len(left) == 0 {
		return refuse(nobody)
	}
	return nil
}

// PostStatus shows something to everybody the phone's status privacy names.
func (a *WhatsmeowAdapter) PostStatus(ctx context.Context, input domain.SendMessageInput, background, id string) (SendReceipt, error) {
	to := types.StatusBroadcastJID
	if err := a.may(to); err != nil {
		return SendReceipt{}, err
	}
	if err := a.audience(ctx); err != nil {
		return SendReceipt{}, err
	}
	var msg *waE2E.Message
	if input.File != nil {
		var err error
		if msg, err = a.buildFile(ctx, input, input.Body, nil); err != nil {
			return SendReceipt{}, err
		}
	} else {
		rgb, err := strconv.ParseUint(strings.TrimPrefix(background, "#"), 16, 24)
		if err != nil {
			return SendReceipt{}, domain.NewTransportError(domain.ErrCodeValidation, "not a colour", false)
		}
		msg = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(input.Body),
			BackgroundArgb: proto.Uint32(0xff000000 | uint32(rgb)), TextArgb: proto.Uint32(0xffffffff), Font: waE2E.ExtendedTextMessage_SYSTEM.Enum()}}
	}
	resp, err := a.cli.SendMessage(ctx, to, msg, whatsmeow.SendRequestExtra{ID: id})
	if err != nil {
		return SendReceipt{}, domain.NewTransportError(domain.ErrCodeInternal, "This wasn’t posted. Try again.", true)
	}
	return SendReceipt{MessageID: id, Timestamp: resp.Timestamp, SenderJID: a.own(to).String(), Raw: keep(msg)}, nil
}

// --- For the window ---

// message is a message of a chat, or a status, which can be quoted and loaded in the same way.
func (a *managedAccount) message(id string) (domain.MessageRecord, error) {
	msg, err := a.store.GetMessage(id)
	if err != nil {
		if p, e := a.store.Status(id); e == nil {
			return p.MessageRecord, nil
		}
		if p, e := a.store.Post(id); e == nil {
			return p.MessageRecord, nil
		}
	}
	return msg, err
}

func (m *Manager) statusChanged(acc *managedAccount) {
	m.Emit(domain.TransportEvent{Type: "status.changed", AccountID: acc.snapshot().ID})
}

func (m *Manager) dropStatus(acc *managedAccount, id string) error {
	files, err := acc.store.DropStatus(id)
	for _, f := range files {
		if blob, err := acc.media.FindByHash(f); err == nil {
			_ = os.Remove(blob.Path)
		}
	}
	return err
}

func (m *Manager) addStatusCallbacks(accountID string, c *ClientCallbacks) {
	c.OnStatus = func(posts []domain.StatusPost) {
		acc, err := m.getAccount(accountID)
		if err != nil {
			return
		}
		news := false
		for _, p := range posts {
			added, err := acc.store.AddStatus(p, "")
			news = news || (err == nil && added)
		}
		if news {
			m.statusChanged(acc)
		}
	}
	c.OnStatusGone = func(id string) {
		if acc, err := m.getAccount(accountID); err == nil && id != "" && m.dropStatus(acc, id) == nil {
			m.statusChanged(acc)
		}
	}
	c.OnStatusSeen = func(ids []string, by *domain.StatusViewer) {
		acc, err := m.getAccount(accountID)
		if err != nil {
			return
		}
		news := false
		for _, id := range ids {
			first := false
			if by == nil {
				first, _ = acc.store.SeeStatus(id)
			} else {
				first, _ = acc.store.StatusSeenBy(id, *by)
			}
			news = news || first
		}
		if news {
			m.statusChanged(acc)
		}
	}
}

// Statuses lists who posted something in the last 24 hours: the own posts first, then the newest.
func (m *Manager) Statuses(ctx context.Context, accountID string) ([]domain.StatusPerson, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, err
	}
	_ = m.dropStatus(acc, "")
	posts, err := acc.store.Statuses()
	if err != nil {
		return nil, mapStoreErr(err)
	}
	phone := acc.phone()
	by := map[string]*domain.StatusPerson{}
	order := []*domain.StatusPerson{}
	for _, p := range posts {
		who := by[p.SenderID]
		if who == nil {
			who = &domain.StatusPerson{ID: p.SenderID, Name: p.SenderName}
			if p.FromMe {
				who.Name, who.AvatarURL = acc.snapshot().DisplayName, acc.snapshot().AvatarURL
			} else if phone != nil {
				c := phone.Chat(ctx, p.SenderID, p.SenderName)
				who.Name, who.AvatarURL = c.Title, c.AvatarURL
			}
			by[p.SenderID] = who
			order = append(order, who)
		}
		who.Posts = append(who.Posts, p)
	}
	slices.SortStableFunc(order, func(a, b *domain.StatusPerson) int {
		if (a.ID == "me") != (b.ID == "me") {
			if a.ID == "me" {
				return -1
			}
			return 1
		}
		return strings.Compare(b.Posts[len(b.Posts)-1].CreatedAt, a.Posts[len(a.Posts)-1].CreatedAt)
	})
	out := make([]domain.StatusPerson, len(order))
	for i, p := range order {
		out[i] = *p
	}
	return out, nil
}

// SeeStatus notes that a post was really watched.
func (m *Manager) SeeStatus(accountID, id string) error {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	p, err := acc.store.Status(id)
	if err != nil {
		return mapStoreErr(err)
	}
	first, err := acc.store.SeeStatus(id)
	if err != nil || !first {
		return mapStoreErr(err)
	}
	if phone := acc.phone(); phone != nil {
		go func() { _ = phone.SeeStatus(context.Background(), p) }()
	}
	m.statusChanged(acc)
	return nil
}

// PostStatus posts and waits for it: whoever posts wants to know whether it is out.
func (m *Manager) PostStatus(ctx context.Context, in domain.PostStatusInput) error {
	acc, phone, err := m.withPhone(in.AccountID)
	if err != nil {
		return err
	}
	in.Body = strings.TrimSpace(in.Body)
	if in.Body == "" && in.Media == nil {
		return domain.NewTransportError(domain.ErrCodeValidation, "nothing to post", false)
	}
	id := phone.NewMessageID()
	send := domain.SendMessageInput{AccountID: in.AccountID, ChatID: store.StatusChat, Body: in.Body}
	post := domain.StatusPost{Background: in.Background, MessageRecord: domain.MessageRecord{ID: id, AccountID: in.AccountID, ChatID: store.StatusChat, SenderID: "me", FromMe: true,
		Kind: domain.MessageKindText, Body: in.Body, Dir: direction(in.Body), Status: domain.MessageStatusSent, Reactions: []domain.Reaction{}}}
	hash := ""
	if in.Media != nil {
		blob, err := acc.media.FindByHash(in.Media.MediaID)
		if err != nil {
			return domain.NewTransportError(domain.ErrCodeValidation, "the file wasn't handed over", false)
		}
		if send.File, err = os.ReadFile(blob.Path); err != nil {
			return domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
		}
		hash = blob.SHA256
		f, shown := *in.Media, *in.Media
		send.Media, send.Thumb = &f, media.FromDataURL(f.ThumbURL)
		shown.MediaID, shown.Caption = id, in.Body
		shown.FullURL = "/api/file?accountId=" + in.AccountID + "&messageId=" + id
		post.Kind, post.Media, post.Background = domain.MessageKind(f.Kind), &shown, ""
	}
	// A closed window doesn't stop it halfway
	ctx, stop := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Minute)
	defer stop()
	r, err := phone.PostStatus(ctx, send, in.Background, id)
	if err != nil {
		return err
	}
	post.CreatedAt, post.SenderJID, post.Raw = nowISO(), r.SenderJID, r.Raw
	if !r.Timestamp.IsZero() {
		post.CreatedAt = domain.FormatTimestamp(r.Timestamp)
	}
	if _, err := acc.store.AddStatus(post, hash); err != nil {
		return mapStoreErr(err)
	}
	m.statusChanged(acc)
	return nil
}

// DeleteStatus takes an own post back, for everybody.
func (m *Manager) DeleteStatus(ctx context.Context, accountID, id string) error {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return err
	}
	p, err := acc.store.Status(id)
	if err != nil {
		return mapStoreErr(err)
	}
	if !p.FromMe {
		return domain.NewTransportError(domain.ErrCodeUnauthorized, "only your own", false)
	}
	if err := phone.DeleteMessage(ctx, store.StatusChat, id); err != nil {
		return err
	}
	if err := m.dropStatus(acc, id); err != nil {
		return mapStoreErr(err)
	}
	m.statusChanged(acc)
	return nil
}
