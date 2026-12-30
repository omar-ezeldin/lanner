package wa

import (
	"cmp"
	"context"
	"fmt"
	"go.mau.fi/whatsmeow/appstate"
	"math"
	"net/url"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
	"github.com/omar-ezeldin/lanner/backend/internal/text"
)

// handleEvent says whether WhatsApp can forget the event: false only for a message that should be stored and isn't.
func (a *WhatsmeowAdapter) handleEvent(raw any) bool {
	ctx := context.Background()
	switch evt := raw.(type) {
	case *events.Message:
		if err := a.handleMessage(ctx, evt); err != nil {
			a.miss()
			return false
		}
	case *events.Receipt:
		a.handleReceipt(ctx, evt)
	case *events.ChatPresence:
		if a.callbacks.OnPresence != nil && !a.isMe(evt.Sender) {
			state := domain.PresenceStateOnline
			if evt.State == types.ChatPresenceComposing {
				state = domain.PresenceStateTyping
				if evt.Media == types.ChatPresenceMediaAudio {
					state = domain.PresenceStateRecording
				}
			}
			chat, who := a.chatOf(ctx, evt.MessageSource), a.known(ctx, evt.Sender, evt.SenderAlt)
			a.callbacks.OnPresence(chat.String(), who.String(), a.name(ctx, who, ""), state, "")
		}
	case *events.Presence:
		if a.callbacks.OnPresence != nil {
			state, seen := domain.PresenceStateOnline, ""
			if evt.Unavailable {
				state = domain.PresenceStateOffline
			}
			if !evt.LastSeen.IsZero() {
				seen = domain.FormatTimestamp(evt.LastSeen)
			}
			who := a.known(ctx, evt.From, types.EmptyJID).String()
			a.callbacks.OnPresence(who, who, "", state, seen)
		}
	case *events.NewsletterJoin, *events.NewsletterLeave:
		if a.callbacks.OnChannels != nil {
			a.callbacks.OnChannels()
		}
	case *events.UndecryptableMessage:
		a.notYet(ctx, evt)
	case *events.HistorySync:
		a.handleHistory(ctx, evt.Data)
	case *events.AppState:
		if evt.GetStickerAction() != nil && len(evt.Index) > 0 && evt.Index[0] == appstate.IndexFavoriteSticker {
			at := time.Now()
			if ts := evt.GetTimestamp(); ts > 0 {
				at = time.UnixMilli(ts)
			}
			a.favoriteSticker(evt.Index, evt.GetStickerAction(), at)
		}
		if c := evt.GetLidContactAction(); c != nil && len(evt.Index) > 1 && evt.Index[0] == appstate.IndexLIDContact {
			if lid, err := types.ParseJID(evt.Index[1]); err == nil {
				a.learn(ctx, lid, c.GetFirstName(), c.GetFullName(), c.GetUsername())
			}
		}
	case *events.AppStateSyncComplete:
		a.sayMe()
		a.ShowOnline(ctx) // the first time it couldn't: that needs the name
		if a.callbacks.OnSettled != nil {
			go a.callbacks.OnSettled()
		}
	case *events.Pin:
		a.placed(ctx, evt.JID, "pin", evt.Action.GetPinned(), evt.Timestamp, a.cli.Store.ChatSettings.PutPinned)
		a.moved(ctx, evt.JID, evt.FromFullSync)
	case *events.AppStateSyncError:
		go a.mend(evt)
	case *events.Mute:
		a.muted(ctx, evt)
		a.moved(ctx, evt.JID, evt.FromFullSync)
	case *events.Archive:
		a.placed(ctx, evt.JID, "archive", evt.Action.GetArchived(), evt.Timestamp, a.cli.Store.ChatSettings.PutArchived)
		a.moved(ctx, evt.JID, evt.FromFullSync)
	case *events.Star:
		if a.callbacks.OnStar != nil {
			a.callbacks.OnStar(evt.MessageID, evt.Action.GetStarred())
		}
	case *events.DeleteForMe:
		if a.callbacks.OnMessageDeleted != nil {
			a.callbacks.OnMessageDeleted(a.here(ctx, evt.ChatJID, types.EmptyJID).String(), evt.MessageID, "me", nil)
		}
	case *events.MarkChatAsRead:
		if a.callbacks.OnReadElsewhere != nil && !evt.FromFullSync {
			a.callbacks.OnReadElsewhere(a.here(ctx, evt.JID, types.EmptyJID).String(), evt.Action.GetRead(), wentTo(evt.Action.GetMessageRange(), evt.Timestamp), nil)
		}
	case *events.ClearChat:
		if a.callbacks.OnChatGone != nil && !evt.FromFullSync {
			a.callbacks.OnChatGone(a.here(ctx, evt.JID, types.EmptyJID).String(), false, wentTo(evt.Action.GetMessageRange(), evt.Timestamp))
		}
	case *events.DeleteChat:
		if a.callbacks.OnChatGone != nil && !evt.FromFullSync {
			a.callbacks.OnChatGone(a.here(ctx, evt.JID, types.EmptyJID).String(), true, wentTo(evt.Action.GetMessageRange(), evt.Timestamp))
		}
	case *events.MediaRetry:
		if ch, ok := a.retries.LoadAndDelete(evt.MessageID); ok {
			ch.(chan *events.MediaRetry) <- evt
		}
	default:
		a.handleConnection(raw)
		a.handlePeople(ctx, raw)
	}
	return true
}

// wentTo is how far a word from the phone about a whole chat goes. What was written later often comes before it.
func wentTo(r *waSyncAction.SyncActionMessageRange, at time.Time) string {
	if last := max(r.GetLastMessageTimestamp(), r.GetLastSystemMessageTimestamp()); last > 0 {
		at = time.Unix(last, 0)
	}
	if at.IsZero() {
		return ""
	}
	// WhatsApp counts in seconds: all of the last one
	return domain.FormatTimestamp(at.Truncate(time.Second).Add(999 * time.Millisecond))
}

func (a *WhatsmeowAdapter) moved(ctx context.Context, jid types.JID, full bool) {
	if !full && a.callbacks.OnPlace != nil {
		a.callbacks.OnPlace(a.here(ctx, jid, types.EmptyJID).String())
	}
}

// chatOf is the chat a message belongs to, by the address Lanner uses.
func (a *WhatsmeowAdapter) chatOf(ctx context.Context, s types.MessageSource) types.JID {
	if s.Chat.IsBroadcastList() && s.IsIncomingBroadcast() {
		return a.known(ctx, s.Sender, s.SenderAlt)
	}
	other := s.RecipientAlt
	if !s.IsFromMe {
		other = s.SenderAlt
	}
	if s.IsGroup {
		other = types.EmptyJID
	}
	return a.known(ctx, s.Chat, other)
}

// sameChat is told when somebody's number became known: what is here under the hidden address belongs to it.
func (a *WhatsmeowAdapter) sameChat(ctx context.Context, was, now types.JID, name string) {
	if from := was.ToNonAD(); from.Server == types.HiddenUserServer && from != now && a.callbacks.OnSameChat != nil {
		a.callbacks.OnSameChat(from.String(), a.chatWith(ctx, now, name))
	}
}

// here is the address Lanner uses for a chat. What still stands under the hidden one is brought there first: the number
// may have become known long after the last message.
func (a *WhatsmeowAdapter) here(ctx context.Context, jid, alt types.JID) types.JID {
	now := a.known(ctx, jid, alt)
	a.sameChat(ctx, jid, now, "")
	for _, other := range a.addresses(ctx, now) {
		if other != jid {
			a.sameChat(ctx, other, now, "")
		}
	}
	return now
}

func ignored(chat types.JID) bool {
	return chat == types.StatusBroadcastJID || chat.Server == types.NewsletterServer || chat.Server == types.BotServer
}

// handleMessage gives back an error only when a message wasn't stored for a reason that can pass.
func (a *WhatsmeowAdapter) handleMessage(ctx context.Context, evt *events.Message) error {
	if evt == nil || evt.Message == nil || a.stickersAgain(evt) {
		return nil
	}
	if evt.Info.Chat == types.StatusBroadcastJID {
		a.handleStatus(ctx, evt)
		return nil
	}
	if evt.Info.Chat.Server == types.NewsletterServer {
		a.handleChannel(ctx, evt)
		return nil
	}
	if ignored(evt.Info.Chat) {
		return nil
	}
	msg := a.unlocked(ctx, evt)
	if msg == nil {
		return nil
	}
	shown := a.waiting.came(evt.Info.ID)
	chatJID := a.chatOf(ctx, evt.Info.MessageSource)
	chat := chatJID.String()
	a.sameChat(ctx, evt.Info.Chat, chatJID, evt.Info.PushName)
	sender := a.personID(ctx, evt.Info.Sender, evt.Info.SenderAlt)
	if shown {
		// A reaction or a change after all: nothing to wait for
		if _, ok := a.line(ctx, evt, msg); !ok && a.callbacks.OnMessageDeleted != nil {
			a.callbacks.OnMessageDeleted(chat, evt.Info.ID, "me", nil)
		}
	}

	if pm := msg.GetProtocolMessage(); pm != nil {
		id := pm.GetKey().GetID()
		by := []string{sender, evt.Info.Sender.ToNonAD().String(), evt.Info.SenderAlt.ToNonAD().String()}
		switch pm.GetType() {
		case waE2E.ProtocolMessage_REVOKE:
			if id != "" && a.callbacks.OnMessageDeleted != nil {
				a.callbacks.OnMessageDeleted(chat, id, "everyone", by)
			}
		case waE2E.ProtocolMessage_MESSAGE_EDIT:
			if id != "" && a.callbacks.OnMessageEdited != nil {
				if rec, ok := a.record(ctx, evt, inside(pm.GetEditedMessage())); ok && rec.Body != "" {
					a.callbacks.OnMessageEdited(chat, id, rec.Body, domain.FormatTimestamp(evt.Info.Timestamp), rec.Mentions, by)
				}
			}
		case waE2E.ProtocolMessage_EPHEMERAL_SETTING:
			if a.callbacks.OnDisappear != nil {
				a.callbacks.OnDisappear(chat, pm.GetEphemeralExpiration())
			}
		}
		return nil
	}
	if rm := msg.GetReactionMessage(); rm != nil {
		a.reaction(chat, sender, a.name(ctx, a.known(ctx, evt.Info.Sender, evt.Info.SenderAlt), evt.Info.PushName), evt.Info.Timestamp, rm)
		return nil
	}
	if msg.GetEncReactionMessage() != nil {
		if rm, err := a.cli.DecryptReaction(ctx, evt); err == nil {
			a.reaction(chat, sender, a.name(ctx, a.known(ctx, evt.Info.Sender, evt.Info.SenderAlt), evt.Info.PushName), evt.Info.Timestamp, rm)
		}
		return nil
	}
	if pin := msg.GetPinInChatMessage(); pin != nil {
		if a.callbacks.OnPin != nil {
			until := ""
			if long := max(msg.GetMessageContextInfo().GetMessageAddOnDurationInSecs(), evt.Message.GetMessageContextInfo().GetMessageAddOnDurationInSecs()); long > 0 {
				until = domain.FormatTimestamp(evt.Info.Timestamp.Add(time.Duration(long) * time.Second))
			}
			a.callbacks.OnPin(chat, pin.GetKey().GetID(), pin.GetType() == waE2E.PinInChatMessage_PIN_FOR_ALL, until)
		}
		return nil
	}
	if up := msg.GetPollUpdateMessage(); up != nil {
		vote, err := a.cli.DecryptPollVote(ctx, evt)
		if err == nil && a.callbacks.OnPollVote != nil {
			a.callbacks.OnPollVote(chat, up.GetPollCreationMessageKey().GetID(), sender, vote.GetSelectedOptions())
		}
		return nil
	}
	if rec, ok := a.line(ctx, evt, msg); ok && a.callbacks.OnMessage != nil {
		return a.callbacks.OnMessage(rec)
	}
	return nil
}

// inside is a document with a caption without its cover.
func inside(msg *waE2E.Message) *waE2E.Message {
	if doc := msg.GetDocumentWithCaptionMessage().GetMessage(); doc != nil {
		return doc
	}
	return msg
}

// unlocked is what a message says. Newer phones lock a change to a message with the key that came with the message itself.
func (a *WhatsmeowAdapter) unlocked(ctx context.Context, evt *events.Message) *waE2E.Message {
	msg := evt.UnwrapRaw().Message
	locked := msg.GetSecretEncryptedMessage()
	if locked.GetSecretEncType() != waE2E.SecretEncryptedMessage_MESSAGE_EDIT {
		return msg
	}
	inside, err := a.cli.DecryptSecretEncryptedMessage(ctx, evt)
	if err != nil {
		return msg // Without the key it can't be read here
	}
	evt.RawMessage = inside
	if msg = evt.UnwrapRaw().Message; msg.GetProtocolMessage() != nil {
		return msg
	}
	return &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: locked.GetTargetMessageKey(), EditedMessage: msg}}
}

func (a *WhatsmeowAdapter) reaction(chat, sender, name string, at time.Time, rm *waE2E.ReactionMessage) {
	if id := rm.GetKey().GetID(); id != "" && a.callbacks.OnReaction != nil {
		a.callbacks.OnReaction(chat, id, domain.Reaction{SenderID: sender, SenderName: name, FromMe: sender == "me", Emoji: rm.GetText(), UpdatedAt: domain.FormatTimestamp(at)})
	}
}

func (a *WhatsmeowAdapter) handleReceipt(ctx context.Context, evt *events.Receipt) {
	if evt.Chat == types.StatusBroadcastJID {
		a.statusReceipt(ctx, evt)
		return
	}
	chatJID := a.chatOf(ctx, evt.MessageSource)
	chat := chatJID.String()
	a.sameChat(ctx, evt.Chat, chatJID, "")
	// Read on the phone or on another computer
	if evt.IsFromMe || a.isMe(evt.Sender) {
		if (evt.Type == types.ReceiptTypeRead || evt.Type == types.ReceiptTypeReadSelf) && a.callbacks.OnReadElsewhere != nil {
			a.callbacks.OnReadElsewhere(chat, true, domain.FormatTimestamp(evt.Timestamp), evt.MessageIDs)
		}
		if (evt.Type == types.ReceiptTypePlayed || evt.Type == types.ReceiptTypePlayedSelf) && a.callbacks.OnPlayedElsewhere != nil {
			a.callbacks.OnPlayedElsewhere(chat, evt.MessageIDs)
		}
		return
	}
	at := domain.FormatTimestamp(evt.Timestamp)
	r := store.Receipt{PersonID: a.personID(ctx, evt.Sender, evt.SenderAlt), DeliveredAt: at}
	switch evt.Type {
	case types.ReceiptTypeRead:
		r.ReadAt = at
	case types.ReceiptTypePlayed:
		r.ReadAt, r.PlayedAt = at, at
	case types.ReceiptTypeDelivered, types.ReceiptTypeInactive:
	default:
		return
	}
	if a.callbacks.OnPersonReceipt == nil {
		return
	}
	for _, id := range evt.MessageIDs {
		r.MessageID = id
		a.callbacks.OnPersonReceipt(chat, r)
	}
}

// --- History ---

func (a *WhatsmeowAdapter) handleHistory(ctx context.Context, data *waHistorySync.HistorySync) {
	if data == nil || a.callbacks.OnHistory == nil {
		return
	}
	a.recentStickers(data.GetRecentStickers())
	a.namesInHistory(ctx, data)
	a.oldStatuses(ctx, data)
	switch data.GetSyncType() {
	case waHistorySync.HistorySync_INITIAL_BOOTSTRAP, waHistorySync.HistorySync_RECENT, waHistorySync.HistorySync_FULL, waHistorySync.HistorySync_ON_DEMAND:
	case waHistorySync.HistorySync_PUSH_NAME:
		if a.callbacks.OnSettled != nil {
			go a.callbacks.OnSettled()
		}
		return
	default:
		return
	}
	var h store.History
	for _, conv := range data.GetConversations() {
		jid, err := types.ParseJID(conv.GetID())
		if err != nil || ignored(jid) || jid.IsBroadcastList() || conv.GetIsParentGroup() {
			continue
		}
		alt, _ := types.ParseJID(conv.GetPnJID())
		at := a.here(ctx, jid, alt)
		if name := conv.GetUsername(); name != "" {
			a.usernames.put(at, name)
		}
		c := a.chatWith(ctx, at, conv.GetDisplayName())
		if c.IsGroup && conv.GetName() != "" {
			c.Title = conv.GetName()
		}
		c.UnreadCount = int(conv.GetUnreadCount())
		c.MarkedUnread = conv.GetMarkedAsUnread() && c.UnreadCount == 0
		c.IsArchived, c.IsPinned = conv.GetArchived(), conv.GetPinned() > 0
		c.DisappearAfter = conv.GetEphemeralExpiration()
		if ts := max(conv.GetConversationTimestamp(), conv.GetLastMsgTimestamp()); ts > 0 {
			c.LastActivityAt = domain.FormatTimestamp(time.Unix(int64(ts), 0))
		}
		h.Chats = append(h.Chats, c)

		unread := c.UnreadCount
		for _, m := range conv.GetMessages() { // the newest first
			rec, receipts, ok := a.oldMessage(ctx, jid, at, m.GetMessage())
			if !ok {
				continue
			}
			if !rec.FromMe {
				rec.Status = domain.MessageStatusRead
				if unread > 0 && rec.CopyOf == "" {
					rec.Status = domain.MessageStatusDelivered
					unread--
				}
			}
			h.Messages = append(h.Messages, rec)
			h.Receipts = append(h.Receipts, receipts...)
		}
	}
	progress := int(data.GetProgress())
	if data.GetSyncType() == waHistorySync.HistorySync_ON_DEMAND {
		progress = 100
	}
	_ = a.callbacks.OnHistory(h, progress)
}

func (a *WhatsmeowAdapter) oldMessage(ctx context.Context, jid, chat types.JID, wm *waWeb.WebMessageInfo) (domain.MessageRecord, []store.Receipt, bool) {
	none := domain.MessageRecord{}
	if wm.GetKey().GetID() == "" {
		return none, nil, false
	}
	evt, err := a.cli.ParseWebMessage(jid, wm)
	if err != nil {
		return none, nil, false
	}
	var rec domain.MessageRecord
	ok := false
	if evt.Message != nil {
		// Not unwrapped once more: of an edited one that would give the change, not what it says now
		rec, ok = a.line(ctx, evt, inside(evt.Message))
	}
	if wm.GetMessageStubType() == waWeb.WebMessageInfo_REVOKE {
		rec, ok = a.head(ctx, evt), true
		rec.Deleted, rec.DeletedScope = true, "everyone"
	}
	// One without an id would take the whole piece with it
	if !ok || rec.ID == "" {
		return none, nil, false
	}
	if change := wm.GetMessage().GetEditedMessage().GetMessage().GetProtocolMessage(); change != nil && !rec.Deleted {
		rec.EditedAt = rec.CreatedAt
		if ms := change.GetTimestampMS(); ms > 0 {
			// The phone's clock may be ahead, and then the next change would look older than this one
			at, now := time.UnixMilli(ms), time.Now().Truncate(time.Second)
			if at.After(now) {
				at = now
			}
			rec.EditedAt = domain.FormatTimestamp(at)
		}
	}
	rec.ChatID = chat.String()
	rec.IsStarred = wm.GetStarred()
	switch wm.GetStatus() {
	case waWeb.WebMessageInfo_DELIVERY_ACK:
		rec.Status = domain.MessageStatusDelivered
	case waWeb.WebMessageInfo_READ, waWeb.WebMessageInfo_PLAYED:
		rec.Status = domain.MessageStatusRead
	}
	for _, r := range wm.GetReactions() {
		who, _ := types.ParseJID(r.GetKey().GetParticipant())
		if who.IsEmpty() {
			who = chat
		}
		id := a.personID(ctx, who, types.EmptyJID)
		if r.GetKey().GetFromMe() {
			id = "me"
		}
		if r.GetText() == "" {
			continue
		}
		rec.Reactions = append(rec.Reactions, domain.Reaction{
			Emoji: r.GetText(), SenderID: id, FromMe: id == "me", SenderName: a.name(ctx, a.known(ctx, who, types.EmptyJID), ""),
			UpdatedAt: domain.FormatTimestamp(time.UnixMilli(r.GetSenderTimestampMS())),
		})
	}
	when := func(s int64) string {
		if s <= 0 {
			return ""
		}
		return domain.FormatTimestamp(time.Unix(s, 0))
	}
	if rec.VoiceNote != nil && wm.GetStatus() == waWeb.WebMessageInfo_PLAYED {
		rec.VoiceNote.Listened = true
	}
	var receipts []store.Receipt
	if rec.FromMe {
		for _, r := range wm.GetUserReceipt() {
			who, err := types.ParseJID(r.GetUserJID())
			if err != nil || a.isMe(who) {
				continue
			}
			receipts = append(receipts, store.Receipt{MessageID: rec.ID, PersonID: a.personID(ctx, who, types.EmptyJID),
				DeliveredAt: when(r.GetReceiptTimestamp()), ReadAt: when(r.GetReadTimestamp()), PlayedAt: when(r.GetPlayedTimestamp())})
		}
	}
	return rec, receipts, true
}

// --- A message as Lanner has it ---

func (a *WhatsmeowAdapter) head(ctx context.Context, evt *events.Message) domain.MessageRecord {
	i := evt.Info
	rec := domain.MessageRecord{
		ID: i.ID, ChatID: a.chatOf(ctx, i.MessageSource).String(), AccountID: a.accountID, FromMe: i.IsFromMe,
		SenderID: "me", SenderJID: i.Sender.ToNonAD().String(), Kind: domain.MessageKindText, Status: domain.MessageStatusSent,
		Reactions: []domain.Reaction{}, CreatedAt: domain.FormatTimestamp(i.Timestamp), Dir: domain.TextDirectionLTR,
	}
	if !i.IsFromMe {
		who := a.known(ctx, i.Sender, i.SenderAlt)
		rec.SenderID, rec.SenderName, rec.Status = who.String(), a.name(ctx, who, i.PushName), domain.MessageStatusDelivered
	}
	if i.IsFromMe && a.isMe(i.Chat) {
		rec.Status = domain.MessageStatusRead // nobody else will ever answer
	}
	return rec
}

// line is a message as it stands in a chat. One that Lanner can't show says so.
func (a *WhatsmeowAdapter) line(ctx context.Context, evt *events.Message, msg *waE2E.Message) (domain.MessageRecord, bool) {
	rec, ok := a.record(ctx, evt, msg)
	if !ok && notYetShown(msg) {
		rec.Kind, rec.Body, ok = domain.MessageKindSystem, unknownText, true
	}
	return rec, ok
}

func (a *WhatsmeowAdapter) record(ctx context.Context, evt *events.Message, msg *waE2E.Message) (domain.MessageRecord, bool) {
	rec := a.head(ctx, evt)
	if evt.IsViewOnce {
		msg = &waE2E.Message{ViewOnceMessage: &waE2E.FutureProofMessage{Message: msg}} // it was unwrapped
	}
	ci, ok := a.fill(&rec, msg)
	if !ok {
		return rec, false
	}
	if rec.Media != nil || rec.ViewOnce != "" {
		sent := evt.RawMessage.GetDeviceSentMessage().GetMessage()
		rec.CopyOf, rec.Sharper = copyOf(evt.Message, evt.Message.GetAssociatedChildMessage().GetMessage(), sent, evt.RawMessage, msg)
		if rec.CopyOf == rec.ID {
			rec.CopyOf = ""
		}
	}
	if ci != nil {
		if rec.ViewOnce == "" {
			rec.Body, rec.Mentions = a.mentions(ctx, rec.Body, ci.GetMentionedJID())
		}
		if ci.GetNonJIDMentions() > 0 {
			rec.Mentions = append(rec.Mentions, domain.Mention{ID: "all", Name: "all"})
		}
		if rec.Media != nil {
			rec.Media.Caption = rec.Body
		}
		rec.Forwarded = ci.GetIsForwarded()
		if ci.GetStanzaID() != "" {
			rec.ReplyToMessageID = ci.GetStanzaID()
			rec.Quoted = a.quoted(ctx, rec.ChatID, ci)
		}
	}
	source := rec.Body
	if source == "" && rec.Poll != nil {
		source = rec.Poll.Question
	}
	rec.Dir = domain.TextDirection(text.DetectDirection(source))
	return rec, true
}

// quoted is the answered message as the answer carries it, for when the message itself isn't here.
func (a *WhatsmeowAdapter) quoted(ctx context.Context, chat string, ci *waE2E.ContextInfo) *domain.MessageRecord {
	who, _ := types.ParseJID(ci.GetParticipant())
	q := domain.MessageRecord{ID: ci.GetStanzaID(), ChatID: chat, AccountID: a.accountID, Kind: domain.MessageKindText,
		Status: domain.MessageStatusRead, Reactions: []domain.Reaction{}, SenderID: a.personID(ctx, who, types.EmptyJID)}
	if remote, err := types.ParseJID(ci.GetRemoteJID()); err == nil && !remote.IsEmpty() {
		q.ChatID = a.known(ctx, remote, types.EmptyJID).String()
	}
	q.FromMe = q.SenderID == "me"
	if !q.FromMe {
		q.SenderName = a.name(ctx, a.known(ctx, who, types.EmptyJID), "")
	}
	inner, ok := a.fill(&q, ci.GetQuotedMessage())
	if !ok {
		return nil
	}
	if inner != nil {
		q.Body, q.Mentions = a.mentions(ctx, q.Body, inner.GetMentionedJID())
	}
	q.Raw, q.Link = nil, nil
	if q.Media != nil {
		q.Media.ThumbURL, q.Media.FullURL = q.Media.PreviewURL, ""
	}
	q.Dir = domain.TextDirection(text.DetectDirection(q.Body))
	return &q
}

// mentions puts names where WhatsApp has numbers.
func (a *WhatsmeowAdapter) mentions(ctx context.Context, body string, who []string) (string, []domain.Mention) {
	var out []domain.Mention
	for _, raw := range who {
		jid, err := types.ParseJID(raw)
		if err != nil || !strings.Contains(body, "@"+jid.User) {
			continue
		}
		m := domain.Mention{ID: a.personID(ctx, jid, types.EmptyJID)}
		if m.ID == "me" && a.cli.Store.PushName != "" {
			m.Name = a.cli.Store.PushName
		} else {
			// In a text a ~ could strike something through
			m.Name = strings.TrimPrefix(a.name(ctx, a.known(ctx, jid, types.EmptyJID), ""), "~")
		}
		body = strings.ReplaceAll(body, "@"+jid.User, "@"+m.Name)
		out = append(out, m)
	}
	return body, out
}

func (a *WhatsmeowAdapter) file(id string) string {
	return "/api/file?accountId=" + a.accountID + "&messageId=" + id
}

func keep(msg *waE2E.Message) []byte {
	raw, err := proto.Marshal(msg)
	if err != nil {
		return nil
	}
	return raw
}

// linkOf is the preview its sender's app made. Only of an address that can be read in the text: a card must not lead elsewhere.
func linkOf(m *waE2E.ExtendedTextMessage) *domain.LinkPreview {
	address := m.GetMatchedText()
	if address == "" || !strings.Contains(m.GetText(), address) || m.GetTitle() == "" && len(m.GetJPEGThumbnail()) == 0 {
		return nil
	}
	if !strings.Contains(address, "://") {
		address = "https://" + address
	}
	if u, err := url.Parse(address); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return nil
	}
	line := func(s string, most int) string {
		r := []rune(strings.Join(strings.Fields(s), " "))
		return string(r[:min(len(r), most)])
	}
	out := &domain.LinkPreview{URL: address, Title: line(m.GetTitle(), 200), Description: line(m.GetDescription(), 300),
		Video: m.GetPreviewType() == waE2E.ExtendedTextMessage_VIDEO}
	if t := m.GetJPEGThumbnail(); len(t) > 0 && len(t) < 256<<10 {
		if out.Width, out.Height = media.PictureSize(t); out.Width > 0 {
			out.ThumbURL = media.DataURL("image/jpeg", t)
		}
	}
	return out
}

// fill puts what a message says into rec. ok is false for what isn't a message to look at.
func (a *WhatsmeowAdapter) fill(rec *domain.MessageRecord, msg *waE2E.Message) (ci *waE2E.ContextInfo, ok bool) {
	if msg == nil {
		return nil, false
	}
	if what, ci := onceIn(msg, false); what != "" {
		markOnce(rec, what)
		return ci, true
	}
	if inner := msg.GetAssociatedChildMessage().GetMessage(); inner != nil {
		msg = inner
	}
	// Only a wrapping around what it says, as posts of channels have
	for _, w := range []*waE2E.FutureProofMessage{msg.GetNewsletterAdminProfileMessage(), msg.GetNewsletterAdminProfileStatusMessage(), msg.GetNewsletterScheduledMessage(),
		msg.GetQuestionMessage(), msg.GetPollCreationMessageV4()} {
		if inner := w.GetMessage(); inner != nil {
			msg = inner
		}
	}
	if m := msg.GetInstantImageMessage(); m != nil {
		msg = &waE2E.Message{ImageMessage: m}
	}
	if m := msg.GetInstantVideoMessage(); m != nil {
		msg = &waE2E.Message{VideoMessage: m}
	}
	isRound := false
	if round := msg.GetPtvMessage(); round != nil {
		isRound = true
		msg = &waE2E.Message{VideoMessage: round}
	}
	jpeg := func(b []byte) string { return media.DataURL("image/jpeg", b) }
	attach := func(kind domain.MessageKind, mime string, size uint64) *domain.MediaAttachment {
		rec.Kind = kind
		rec.Raw = keep(msg)
		rec.Media = &domain.MediaAttachment{MediaID: rec.ID, Kind: string(kind), MimeType: mime, SizeBytes: int64(size),
			FullURL: a.file(rec.ID), Caption: rec.Body}
		return rec.Media
	}
	switch {
	case msg.GetConversation() != "":
		rec.Body = msg.GetConversation()
		return nil, true
	case msg.GetExtendedTextMessage() != nil:
		m := msg.GetExtendedTextMessage()
		rec.Body, rec.Link = m.GetText(), linkOf(m)
		if rec.Link != nil && m.GetThumbnailDirectPath() != "" && m.GetThumbnailWidth() > 0 && m.GetThumbnailHeight() > 0 {
			rec.Raw, rec.Link.FullURL = keep(msg), a.file(rec.ID)
			rec.Link.Width, rec.Link.Height = int(m.GetThumbnailWidth()), int(m.GetThumbnailHeight())
		}
		return m.GetContextInfo(), rec.Body != ""
	case msg.GetImageMessage() != nil:
		m := msg.GetImageMessage()
		rec.Body = m.GetCaption()
		f := attach(domain.MessageKindImage, m.GetMimetype(), m.GetFileLength())
		f.Width, f.Height, f.PreviewURL = int(m.GetWidth()), int(m.GetHeight()), jpeg(m.GetJPEGThumbnail())
		return m.GetContextInfo(), true
	case msg.GetVideoMessage() != nil:
		m := msg.GetVideoMessage()
		rec.Body = m.GetCaption()
		f := attach(domain.MessageKindVideo, m.GetMimetype(), m.GetFileLength())
		f.Width, f.Height, f.ThumbURL = int(m.GetWidth()), int(m.GetHeight()), jpeg(m.GetJPEGThumbnail())
		f.PreviewURL = f.ThumbURL
		f.DurationMs, f.Gif = int(m.GetSeconds())*1000, m.GetGifPlayback()
		f.Round = isRound
		return m.GetContextInfo(), true
	case msg.GetAudioMessage() != nil:
		m := msg.GetAudioMessage()
		// Without that mark it is a sound file, or a voice message that somebody forwarded: both are played
		rec.Kind, rec.Raw = domain.MessageKindAudio, keep(msg)
		if m.GetPTT() {
			rec.Kind = domain.MessageKindVoice
		}
		rec.VoiceNote = &domain.VoiceNote{MediaID: rec.ID, URL: a.file(rec.ID), MimeType: m.GetMimetype(),
			DurationMs: int(m.GetSeconds()) * 1000, Waveform: make([]float64, 0, 64)}
		for _, v := range m.GetWaveform() {
			rec.VoiceNote.Waveform = append(rec.VoiceNote.Waveform, math.Max(0.1, math.Min(1, float64(v)/100)))
		}
		if len(rec.VoiceNote.Waveform) == 0 {
			rec.VoiceNote.Waveform = store.NoWaveform()
		}
		return m.GetContextInfo(), true
	case msg.GetDocumentMessage() != nil:
		m := msg.GetDocumentMessage()
		rec.Body = m.GetCaption()
		f := attach(domain.MessageKindDocument, m.GetMimetype(), m.GetFileLength())
		f.FileName, f.PageCount = m.GetFileName(), int(m.GetPageCount())
		if f.FileName == "" {
			f.FileName = m.GetTitle()
		}
		if t := m.GetJPEGThumbnail(); len(t) > 0 {
			f.ThumbURL = jpeg(t)
			f.Width, f.Height = media.PictureSize(t)
		}
		return m.GetContextInfo(), true
	case msg.GetStickerMessage() != nil:
		m := msg.GetStickerMessage()
		f := attach(domain.MessageKindSticker, m.GetMimetype(), m.GetFileLength())
		f.Width, f.Height, f.Caption = int(m.GetWidth()), int(m.GetHeight()), m.GetAccessibilityLabel()
		if audible(m.GetAudioMessage()) {
			f.SoundURL = soundURL(a.accountID, rec.ID)
		}
		return m.GetContextInfo(), true
	}
	for _, poll := range []*waE2E.PollCreationMessage{msg.GetPollCreationMessage(), msg.GetPollCreationMessageV2(),
		msg.GetPollCreationMessageV3(), msg.GetPollCreationMessageV5(), msg.GetPollCreationMessageV6()} {
		if poll == nil {
			continue
		}
		rec.Kind, rec.Raw = domain.MessageKindPoll, keep(msg)
		rec.Poll = &domain.PollData{Question: poll.GetName(), MultiSelect: poll.GetSelectableOptionsCount() != 1}
		for i, o := range poll.GetOptions() {
			rec.Poll.Options = append(rec.Poll.Options, domain.PollOption{ID: fmt.Sprintf("opt-%d", i+1), Label: o.GetOptionName(), VoterIDs: []string{}})
		}
		return poll.GetContextInfo(), true
	}
	say, ci := inWords(msg)
	rec.Body = say
	return ci, say != ""
}

const unknownText = "Lanner can’t show this kind of message yet. Open it on your phone."

// notYetShown is what somebody sent to be looked at, and Lanner knows nothing of. Everything else that comes as a
// message is work between the devices, and nobody has to hear of it.
func notYetShown(m *waE2E.Message) bool {
	return m.GetStickerPackMessage() != nil || m.GetAudioStickerPackMessage() != nil || m.GetProductMessage() != nil || m.GetOrderMessage() != nil ||
		m.GetInvoiceMessage() != nil || m.GetSendPaymentMessage() != nil || m.GetRequestPaymentMessage() != nil || m.GetPaymentInviteMessage() != nil ||
		m.GetPaymentReminderMessage() != nil || m.GetSplitPaymentMessage() != nil || m.GetPaymentDetailsMessage() != nil ||
		m.GetEventInviteMessage() != nil || m.GetMusicMessage() != nil || m.GetRichResponseMessage() != nil || m.GetHighlyStructuredMessage() != nil ||
		m.GetNewsletterAdminInviteMessage() != nil || m.GetNewsletterFollowerInviteMessageV2() != nil || m.GetRequestLocationMessage() != nil ||
		m.GetRequestPhoneNumberMessage() != nil || m.GetScheduledCallCreationMessage() != nil || m.GetCommentMessage() != nil
}

// inWords is for messages Lanner has no picture of its own for: what they say, as text.
func inWords(msg *waE2E.Message) (string, *waE2E.ContextInfo) {
	place := func(name, address string, lat, long float64) string {
		words := strings.TrimSpace(name + "\n" + address)
		return strings.TrimSpace(fmt.Sprintf("📍 %s\nhttps://maps.google.com/?q=%.6f,%.6f", words, lat, long))
	}
	lines := func(parts ...string) string {
		var out []string
		for _, p := range parts {
			if strings.TrimSpace(p) != "" {
				out = append(out, p)
			}
		}
		return strings.Join(out, "\n")
	}
	switch {
	case msg.GetLocationMessage() != nil:
		m := msg.GetLocationMessage()
		return place(m.GetName(), m.GetAddress(), m.GetDegreesLatitude(), m.GetDegreesLongitude()), m.GetContextInfo()
	case msg.GetLiveLocationMessage() != nil:
		m := msg.GetLiveLocationMessage()
		return place("Live location", m.GetCaption(), m.GetDegreesLatitude(), m.GetDegreesLongitude()), m.GetContextInfo()
	case msg.GetContactMessage() != nil:
		m := msg.GetContactMessage()
		return lines("👤 "+m.GetDisplayName(), numbersIn(m.GetVcard())), m.GetContextInfo()
	case msg.GetContactsArrayMessage() != nil:
		m := msg.GetContactsArrayMessage()
		var out []string
		for _, c := range m.GetContacts() {
			out = append(out, lines("👤 "+c.GetDisplayName(), numbersIn(c.GetVcard())))
		}
		return lines(out...), m.GetContextInfo()
	case msg.GetGroupInviteMessage() != nil:
		m := msg.GetGroupInviteMessage()
		return lines("Invitation to the group "+m.GetGroupName(), m.GetCaption()), m.GetContextInfo()
	case msg.GetEventMessage() != nil:
		m := msg.GetEventMessage()
		at := ""
		if m.GetStartTime() > 0 {
			at = time.Unix(m.GetStartTime(), 0).Format("Mon 2 Jan, 15:04")
		}
		return lines("📅 "+m.GetName(), at, m.GetDescription(), m.GetLocation().GetName()), m.GetContextInfo()
	case msg.GetPollResultSnapshotMessage() != nil || msg.GetPollResultSnapshotMessageV3() != nil:
		m := cmp.Or(msg.GetPollResultSnapshotMessage(), msg.GetPollResultSnapshotMessageV3())
		out := []string{"📊 " + m.GetName()}
		for _, v := range m.GetPollVotes() {
			out = append(out, fmt.Sprintf("%s: %d", v.GetOptionName(), v.GetOptionVoteCount()))
		}
		return lines(out...), m.GetContextInfo()
	case msg.GetTemplateMessage() != nil:
		m := msg.GetTemplateMessage()
		t := m.GetHydratedTemplate()
		return lines(t.GetHydratedTitleText(), t.GetHydratedContentText(), t.GetHydratedFooterText()), m.GetContextInfo()
	case msg.GetButtonsMessage() != nil:
		m := msg.GetButtonsMessage()
		return lines(m.GetText(), m.GetContentText(), m.GetFooterText()), m.GetContextInfo()
	case msg.GetListMessage() != nil:
		m := msg.GetListMessage()
		return lines(m.GetTitle(), m.GetDescription(), m.GetFooterText()), m.GetContextInfo()
	case msg.GetInteractiveMessage() != nil:
		m := msg.GetInteractiveMessage()
		return lines(m.GetHeader().GetTitle(), m.GetBody().GetText(), m.GetFooter().GetText()), m.GetContextInfo()
	case msg.GetButtonsResponseMessage() != nil:
		return msg.GetButtonsResponseMessage().GetSelectedDisplayText(), msg.GetButtonsResponseMessage().GetContextInfo()
	case msg.GetListResponseMessage() != nil:
		return msg.GetListResponseMessage().GetTitle(), msg.GetListResponseMessage().GetContextInfo()
	case msg.GetTemplateButtonReplyMessage() != nil:
		return msg.GetTemplateButtonReplyMessage().GetSelectedDisplayText(), msg.GetTemplateButtonReplyMessage().GetContextInfo()
	}
	return "", nil
}

func numbersIn(card string) string {
	var out []string
	for _, line := range strings.Split(card, "\n") {
		if head, number, ok := strings.Cut(strings.TrimSpace(line), ":"); ok && strings.Contains(strings.ToUpper(head), "TEL") {
			out = append(out, strings.TrimSpace(number))
		}
	}
	return strings.Join(out, "\n")
}
