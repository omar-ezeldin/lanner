package wa

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/reflect/protoreflect"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

const (
	postsAtOnce = 30
	channelsAge = 10 * time.Minute
	// How many channels are asked for their last post when the page opens for the first time, one after the other.
	firstLook = 40
)

// --- From WhatsApp ---

func (a *WhatsmeowAdapter) channel(n *types.NewsletterMetadata) domain.Channel {
	t := n.ThreadMeta
	picture := t.Preview.DirectPath
	if picture == "" && t.Picture != nil {
		picture = t.Picture.DirectPath
	}
	id := n.ID.String()
	c := domain.Channel{ID: id, Name: strings.TrimSpace(t.Name.Text), Description: strings.TrimSpace(t.Description.Text), Followers: t.SubscriberCount,
		Verified: t.VerificationState == types.NewsletterVerificationStateVerified}
	if t.InviteCode != "" {
		c.Link = whatsmeow.NewsletterLinkPrefix + t.InviteCode
	}
	if strings.HasPrefix(picture, "/") {
		a.channelPictures.Store(id, picture)
		c.AvatarURL = a.avatar(n.ID)
	}
	if m := n.ViewerMeta; m != nil {
		c.Following = m.Role != "" && m.Role != types.NewsletterRoleGuest
	}
	return c
}

// channelPicture loads a channel's small picture. It isn't kept where people's are.
func (a *WhatsmeowAdapter) channelPicture(ctx context.Context, jid types.JID, whole bool) ([]byte, error) {
	if whole {
		n, err := a.cli.GetNewsletterInfo(ctx, jid)
		if err != nil {
			return nil, err
		}
		if n != nil && n.ThreadMeta.Picture != nil && strings.HasPrefix(n.ThreadMeta.Picture.DirectPath, "/") {
			return loadPicture(ctx, "https://pps.whatsapp.net"+n.ThreadMeta.Picture.DirectPath)
		}
	}
	path, ok := a.channelPictures.Load(jid.String())
	if !ok {
		n, err := a.cli.GetNewsletterInfo(ctx, jid)
		if err != nil {
			return nil, err
		}
		a.channel(n)
		if path, ok = a.channelPictures.Load(jid.String()); !ok {
			return nil, nil
		}
	}
	return loadPicture(ctx, "https://pps.whatsapp.net"+path.(string))
}

// silent are the parts of a message that are nothing to look at.
var silent = map[string]bool{"messageContextInfo": true, "protocolMessage": true, "senderKeyDistributionMessage": true, "reactionMessage": true, "encReactionMessage": true,
	"pollUpdateMessage": true, "pinInChatMessage": true, "keepInChatMessage": true, "albumMessage": true, "encCommentMessage": true}

// unknownKind names what a post is that Lanner has no picture for; empty when there is nothing to see in it.
func unknownKind(msg *waE2E.Message) string {
	kind := ""
	if msg != nil {
		msg.ProtoReflect().Range(func(f protoreflect.FieldDescriptor, _ protoreflect.Value) bool {
			if !silent[f.JSONName()] {
				kind = f.JSONName()
			}
			return kind == ""
		})
	}
	return kind
}

// post reads one message of a channel. One of a kind that Lanner can't show says so: a channel must not look empty when it isn't.
func (a *WhatsmeowAdapter) post(ctx context.Context, jid types.JID, id types.MessageID, server types.MessageServerID, at time.Time, msg *waE2E.Message) (domain.ChannelPost, bool) {
	evt := &events.Message{Message: msg, RawMessage: msg, Info: types.MessageInfo{ID: id, ServerID: server, Timestamp: at, MessageSource: types.MessageSource{Chat: jid, Sender: jid}}}
	rec, ok := a.record(ctx, evt, evt.UnwrapRaw().Message)
	if server == 0 {
		return domain.ChannelPost{}, false
	}
	if !ok {
		kind := unknownKind(evt.Message)
		if kind == "" || kind == "extendedTextMessage" {
			return domain.ChannelPost{}, false
		}
		rec.Kind, rec.Body = domain.MessageKindSystem, "Lanner can’t show this kind of post yet ("+kind+"). Open it on your phone."
	}
	rec.ChatID, rec.SenderID, rec.SenderName, rec.FromMe = jid.String(), jid.String(), "", false
	rec.ReplyToMessageID, rec.Quoted = "", nil
	if rec.Media != nil || rec.VoiceNote != nil {
		rec.Raw = keep(evt.Message)
	}
	return domain.ChannelPost{MessageRecord: rec, ServerID: int(server)}, true
}

func (a *WhatsmeowAdapter) handleChannel(ctx context.Context, evt *events.Message) {
	if pm := evt.UnwrapRaw().Message.GetProtocolMessage(); pm != nil {
		if pm.GetType() == waE2E.ProtocolMessage_REVOKE && a.callbacks.OnPostGone != nil {
			a.callbacks.OnPostGone(evt.Info.Chat.String(), pm.GetKey().GetID())
		}
		return
	}
	at := evt.Info.Timestamp
	if m := evt.NewsletterMeta; m != nil && !m.OriginalTS.IsZero() {
		at = m.OriginalTS
	}
	if p, ok := a.post(ctx, evt.Info.Chat, evt.Info.ID, evt.Info.ServerID, at, evt.Message); ok && a.callbacks.OnPost != nil {
		a.callbacks.OnPost(evt.Info.Chat.String(), p)
	}
}

func channelJID(id string) (types.JID, error) {
	jid, err := types.ParseJID(id)
	if err != nil || jid.Server != types.NewsletterServer {
		return types.JID{}, refuse("This isn’t a channel.")
	}
	return jid, nil
}

// Channels asks which ones are followed.
func (a *WhatsmeowAdapter) Channels(ctx context.Context) ([]domain.Channel, error) {
	if !a.IsConnected() {
		return nil, errOffline
	}
	all, err := a.cli.GetSubscribedNewsletters(ctx)
	if err != nil {
		return nil, told(err)
	}
	out := make([]domain.Channel, 0, len(all))
	for _, n := range all {
		c := a.channel(n)
		c.Following = true
		out = append(out, c)
	}
	return out, nil
}

// Channel asks for everything about one.
func (a *WhatsmeowAdapter) Channel(ctx context.Context, id string) (domain.Channel, error) {
	jid, err := channelJID(id)
	if err != nil {
		return domain.Channel{}, err
	}
	if !a.IsConnected() {
		return domain.Channel{}, errOffline
	}
	n, err := a.cli.GetNewsletterInfo(ctx, jid)
	if err != nil {
		return domain.Channel{}, told(err)
	}
	if n == nil {
		return domain.Channel{}, refuse("This channel is gone.")
	}
	return a.channel(n), nil
}

// ChannelPosts asks for posts before one (0: the newest).
func (a *WhatsmeowAdapter) ChannelPosts(ctx context.Context, id string, before, n int) ([]domain.ChannelPost, error) {
	jid, err := channelJID(id)
	if err != nil {
		return nil, err
	}
	if !a.IsConnected() {
		return nil, errOffline
	}
	got, err := a.cli.GetNewsletterMessages(ctx, jid, &whatsmeow.GetNewsletterMessagesParams{Count: n, Before: types.MessageServerID(before)})
	if err != nil {
		return nil, told(err)
	}
	var out []domain.ChannelPost
	for _, m := range got {
		if m.Message == nil {
			continue
		}
		if p, ok := a.post(ctx, jid, m.MessageID, m.MessageServerID, m.Timestamp, m.Message); ok {
			p.Views, p.Counts = m.ViewsCount, m.ReactionCounts
			out = append(out, p)
		}
	}
	return out, nil
}

// channelCode takes the code out of a link to a channel.
func channelCode(link string) (string, error) {
	link = strings.TrimSpace(link)
	for _, start := range []string{"https://", "http://", "www."} {
		link = strings.TrimPrefix(link, start)
	}
	code, ok := strings.CutPrefix(link, "whatsapp.com/channel/")
	if at := strings.IndexAny(code, "/?#"); at >= 0 {
		code = code[:at]
	}
	if !ok || len(code) < 10 || len(code) > 64 || strings.Trim(code, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_") != "" {
		return "", refuse("This isn’t a link to a channel.")
	}
	return code, nil
}

// LookAtChannel tells about the channel behind a link.
func (a *WhatsmeowAdapter) LookAtChannel(ctx context.Context, link string) (domain.Channel, error) {
	code, err := channelCode(link)
	if err != nil {
		return domain.Channel{}, err
	}
	if !a.IsConnected() {
		return domain.Channel{}, errOffline
	}
	n, err := a.cli.GetNewsletterInfoWithInvite(ctx, code)
	if err != nil || n == nil || n.ID.IsEmpty() {
		return domain.Channel{}, refuse("There is no channel behind this link.")
	}
	return a.channel(n), nil
}

// FollowChannel follows a channel or stops it.
func (a *WhatsmeowAdapter) FollowChannel(ctx context.Context, id string, on bool) error {
	jid, err := channelJID(id)
	if err != nil {
		return err
	}
	if err := a.shows(); err != nil {
		return err
	}
	if on {
		return told(a.cli.FollowNewsletter(ctx, jid))
	}
	return told(a.cli.UnfollowNewsletter(ctx, jid))
}

// ReactToPost reacts; no emoji takes it back. Others only see the sum.
func (a *WhatsmeowAdapter) ReactToPost(ctx context.Context, id string, server int, emoji string) error {
	jid, err := channelJID(id)
	if err != nil {
		return err
	}
	if err := a.shows(); err != nil {
		return err
	}
	return told(a.cli.NewsletterSendReaction(ctx, jid, types.MessageServerID(server), emoji, ""))
}

// ViewPosts counts posts as seen, unless reading is kept quiet.
func (a *WhatsmeowAdapter) ViewPosts(ctx context.Context, id string, servers []int) error {
	jid, err := channelJID(id)
	if err != nil || a.options.Quiet() || a.options.SelfOnly || !a.IsConnected() || len(servers) == 0 {
		return err
	}
	ids := make([]types.MessageServerID, len(servers))
	for i, s := range servers {
		ids[i] = types.MessageServerID(s)
	}
	return a.cli.NewsletterMarkViewed(ctx, jid, ids)
}

// --- The manager's side ---

func (m *Manager) channelsChanged(acc *managedAccount) {
	m.Emit(domain.TransportEvent{Type: "channels.changed", AccountID: acc.snapshot().ID})
}

func (m *Manager) dropPosts(acc *managedAccount, id string) {
	files, _ := acc.store.DropPosts(id)
	for _, f := range files {
		if blob, err := acc.media.FindByHash(f); err == nil {
			_ = os.Remove(blob.Path)
		}
	}
}

func (m *Manager) addChannelCallbacks(accountID string, c *ClientCallbacks) {
	c.OnPost = func(channelID string, p domain.ChannelPost) {
		if acc, err := m.getAccount(accountID); err == nil && acc.store.PutPosts(channelID, []domain.ChannelPost{p}) == nil {
			m.channelsChanged(acc)
		}
	}
	c.OnPostGone = func(_, id string) {
		if acc, err := m.getAccount(accountID); err == nil && id != "" {
			m.dropPosts(acc, id)
			m.channelsChanged(acc)
		}
	}
	c.OnChannels = func() {
		if acc, err := m.getAccount(accountID); err == nil {
			acc.channelsAt.Store(0)
			m.channelsChanged(acc)
		}
	}
}

// Channels lists the followed channels, the newest post first. WhatsApp is asked now and then;
// without it the list from last time is there.
func (m *Manager) Channels(ctx context.Context, accountID string) ([]domain.Channel, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, err
	}
	phone := acc.phone()
	if phone != nil && phone.IsConnected() && time.Since(time.Unix(acc.channelsAt.Load(), 0)) > channelsAge {
		if all, err := phone.Channels(ctx); err == nil && acc.store.PutChannels(all) == nil {
			acc.channelsAt.Store(time.Now().Unix())
			m.dropPosts(acc, "")
			if acc.channelsFilled.CompareAndSwap(false, true) {
				go m.fillChannels(acc, phone)
			}
		}
	}
	out, err := acc.store.Channels()
	if err != nil {
		return nil, mapStoreErr(err)
	}
	slices.SortStableFunc(out, func(a, b domain.Channel) int {
		at := func(c domain.Channel) string {
			if c.Last == nil {
				return ""
			}
			return c.Last.CreatedAt
		}
		if c := strings.Compare(at(b), at(a)); c != 0 {
			return c
		}
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return out, nil
}

// fillChannels gets what the list of channels left out: how many follow one, and its last posts. At an easy pace.
func (m *Manager) fillChannels(acc *managedAccount, phone Phone) {
	all, _ := acc.store.Channels()
	asked := 0
	for _, c := range all {
		if c.Last != nil && c.Followers > 0 {
			continue
		}
		if asked++; asked > firstLook || !phone.IsConnected() {
			break
		}
		ctx, stop := context.WithTimeout(context.Background(), 20*time.Second)
		if c.Followers == 0 {
			if full, err := phone.Channel(ctx, c.ID); err == nil && full.Followers > 0 {
				full.Following = true
				_ = acc.store.PutChannel(full)
			}
		}
		if c.Last == nil {
			// Some of them may be of a kind that Lanner can't show
			if posts, err := phone.ChannelPosts(ctx, c.ID, 0, 20); err == nil {
				_ = acc.store.PutPosts(c.ID, posts)
			}
		}
		stop()
		if asked%5 == 0 {
			m.channelsChanged(acc)
		}
		time.Sleep(700 * time.Millisecond)
	}
	if asked > 0 {
		m.channelsChanged(acc)
	}
}

// ChannelPosts gives posts before one (0: the newest), the oldest first.
func (m *Manager) ChannelPosts(ctx context.Context, accountID, channelID string, before int) ([]domain.ChannelPost, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return nil, err
	}
	got, problem := phone.ChannelPosts(ctx, channelID, before, postsAtOnce)
	if problem == nil {
		if err := acc.store.PutPosts(channelID, got); err != nil {
			return nil, mapStoreErr(err)
		}
	}
	out, err := acc.store.Posts(channelID, before, postsAtOnce)
	if err != nil {
		return nil, mapStoreErr(err)
	}
	if len(out) == 0 && problem != nil {
		return nil, problem
	}
	return out, nil
}

// SeeChannel notes that a channel was read.
func (m *Manager) SeeChannel(ctx context.Context, accountID, channelID string, servers []int) error {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return err
	}
	news, err := acc.store.SeeChannel(channelID)
	if err != nil {
		return mapStoreErr(err)
	}
	if news {
		m.channelsChanged(acc)
	}
	if len(servers) > postsAtOnce {
		servers = servers[len(servers)-postsAtOnce:]
	}
	_ = phone.ViewPosts(ctx, channelID, servers) // only a number for its owner
	return nil
}

// LookAtChannel tells about the channel behind a link.
func (m *Manager) LookAtChannel(ctx context.Context, accountID, link string) (domain.Channel, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.Channel{}, err
	}
	c, err := phone.LookAtChannel(ctx, link)
	if err != nil {
		return c, err
	}
	// The answer to a link doesn't say whether it is followed
	if known, err := acc.store.Channel(c.ID); err == nil {
		c.Following = known.Following
	}
	return c, mapStoreErr(acc.store.PutChannel(c))
}

// FollowChannel follows a channel or stops it.
func (m *Manager) FollowChannel(ctx context.Context, accountID, channelID string, on bool) error {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return err
	}
	if err := phone.FollowChannel(ctx, channelID, on); err != nil {
		return err
	}
	if c, err := acc.store.Channel(channelID); err == nil {
		c.Following = on
		_ = acc.store.PutChannel(c)
	}
	m.channelsChanged(acc)
	return nil
}

// ReactToPost reacts to a post, or takes it back.
func (m *Manager) ReactToPost(ctx context.Context, accountID, channelID, postID string, server int, emoji string) error {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return err
	}
	if err := phone.ReactToPost(ctx, channelID, server, emoji); err != nil {
		return err
	}
	// A post of a channel that was only looked at may be gone from here by now
	if err := acc.store.SetPostReaction(postID, emoji); !errors.Is(err, store.ErrNotFound) {
		return mapStoreErr(err)
	}
	return nil
}
