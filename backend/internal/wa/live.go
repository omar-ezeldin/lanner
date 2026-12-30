package wa

import (
	"cmp"
	"context"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
	"github.com/omar-ezeldin/lanner/backend/internal/text"
)

// Phone is what a client can do beyond sending, when a real phone is behind it.
type Phone interface {
	AccountClient
	IsLoggedIn() bool
	Me() (phone, name string)
	OnlyFor(allowed func(phone string) bool)
	Unlink(ctx context.Context) error
	ShowOnline(ctx context.Context)
	NewMessageID() string

	Name(ctx context.Context, id string) string
	AskUsernames(ctx context.Context, ids []string)
	Chat(ctx context.Context, id, push string) domain.ChatSummary
	Contacts(ctx context.Context) ([]domain.Contact, error)
	Find(ctx context.Context, phone string) (string, error)
	Person(ctx context.Context, id string) (domain.Person, error)
	// Avatar is the small picture, or the whole one
	Avatar(ctx context.Context, id string, whole bool) ([]byte, error)
	// Channel asks for everything about one channel; the list of all leaves things out
	Channel(ctx context.Context, id string) (domain.Channel, error)
	Watch(ctx context.Context, id string)
	Place(ctx context.Context, id string) (pinned, archived, muted bool, until *string, found bool)
	Group(ctx context.Context, id string) (domain.ChatDetails, error)

	MarkRead(ctx context.Context, chatID string, unread []store.Unread) error
	MarkPlayed(ctx context.Context, chatID, senderID, id string) error
	EditCaption(ctx context.Context, chatID, id string, raw []byte, caption string, mentions []domain.Mention) (time.Time, error)
	SetChat(ctx context.Context, chatID string, set ChatSetting) error
	Star(ctx context.Context, chatID, senderID string, fromMe bool, id string, starred bool) error
	PinMessage(ctx context.Context, chatID, senderID string, fromMe bool, id string, pinned bool) error
	Block(ctx context.Context, id string, blocked bool) error
	Leave(ctx context.Context, id string) error
	SetMember(ctx context.Context, group, person string, role *string) error
	NewGroup(ctx context.Context, title string, members []string) (d domain.ChatDetails, notAdded []string, err error)
	ChangeGroup(ctx context.Context, id string, c domain.GroupChange) (notAdded []string, err error)
	GroupLink(ctx context.Context, id string, reset bool) (string, error)
	Invite(ctx context.Context, link string) (domain.GroupInvite, error)
	Join(ctx context.Context, link string) (chat domain.ChatDetails, in bool, err error)
	SetProfile(ctx context.Context, c domain.ProfileChange) error
	Sticker(ctx context.Context, raw []byte) ([]byte, error)
	FavoriteSticker(ctx context.Context, k keptSticker, picture []byte) error
	StickerAgain(ctx context.Context, raw, sum []byte) ([]byte, error)
	AskStickers(ctx context.Context) error
	AskPeople(ctx context.Context) error
	AskMutes(ctx context.Context) error
	Download(ctx context.Context, m domain.MessageRecord, raw []byte) ([]byte, error)

	Channels(ctx context.Context) ([]domain.Channel, error)
	ChannelPosts(ctx context.Context, id string, before, n int) ([]domain.ChannelPost, error)
	LookAtChannel(ctx context.Context, link string) (domain.Channel, error)
	FollowChannel(ctx context.Context, id string, on bool) error
	ReactToPost(ctx context.Context, id string, server int, emoji string) error
	ViewPosts(ctx context.Context, id string, servers []int) error

	SeeStatus(ctx context.Context, p domain.StatusPost) error
	PostStatus(ctx context.Context, input domain.SendMessageInput, background, id string) (SendReceipt, error)
}

// live is the part of the manager that only matters with a real phone.
type live struct {
	quiet   atomic.Bool
	hidden  atomic.Bool
	looking atomic.Bool
	link    *linking
	loads   sync.Map // what is being loaded now -> chan struct{}
	jobs    sync.Map // what is on its way out: account and message -> *sending
	turns   turns
	over    chan struct{} // closed with the manager
	avatars sync.Mutex
}

func (a *managedAccount) phone() Phone {
	p, _ := a.getClient().(Phone)
	return p
}

func numberOf(chatID string) string {
	if user, ok := strings.CutSuffix(chatID, "@s.whatsapp.net"); ok {
		return "+" + user
	}
	return ""
}

// --- Settings of the engine ---

type settings struct {
	Quiet bool `json:"quiet"`
	// Not there: as Quiet, which was both at first
	Hidden *bool `json:"hidden,omitempty"`
}

func (m *Manager) settingsFile() string { return filepath.Join(m.dataDir, "settings.json") }

func (m *Manager) loadSettings() {
	s := settings{Quiet: true}
	if raw, err := os.ReadFile(m.settingsFile()); err == nil {
		_ = json.Unmarshal(raw, &s)
	}
	m.quiet.Store(s.Quiet)
	m.hidden.Store(s.Quiet)
	if s.Hidden != nil {
		m.hidden.Store(*s.Hidden)
	}
}

// Quiet says whether others are kept from seeing what is read here.
func (m *Manager) Quiet() bool { return m.quiet.Load() }

// SetQuiet turns that on or off.
func (m *Manager) SetQuiet(on bool) error { return m.saveSettings(on, m.Hidden()) }

// Hidden says whether others are kept from seeing that somebody is online or typing.
func (m *Manager) Hidden() bool { return m.hidden.Load() }

// SetHidden turns that on or off.
func (m *Manager) SetHidden(on bool) error {
	err := m.saveSettings(m.Quiet(), on)
	if err == nil {
		m.showOnline()
	}
	return err
}

// Looking says whether somebody is in front of the window.
func (m *Manager) Looking() bool { return m.looking.Load() }

// SetLooking is told by the window.
func (m *Manager) SetLooking(on bool) {
	if m.looking.Swap(on) != on {
		m.showOnline()
	}
}

func (m *Manager) saveSettings(quiet, hidden bool) error {
	raw, _ := json.Marshal(settings{Quiet: quiet, Hidden: &hidden})
	if err := os.WriteFile(m.settingsFile(), raw, 0o600); err != nil {
		return domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	m.quiet.Store(quiet)
	m.hidden.Store(hidden)
	return nil
}

func (m *Manager) showOnline() {
	for _, acc := range m.all() {
		if p := acc.phone(); p != nil {
			go p.ShowOnline(context.Background())
		}
	}
}

func (m *Manager) all() []*managedAccount {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]*managedAccount, 0, len(m.accounts))
	for _, id := range m.accountOrder {
		if acc, ok := m.accounts[id]; ok {
			out = append(out, acc)
		}
	}
	return out
}

// Start connects every linked phone.
func (m *Manager) Start(ctx context.Context) {
	for _, acc := range m.all() {
		id := acc.snapshot().ID
		cli, err := m.EnsureAccountClient(ctx, id)
		if err != nil {
			m.CallbacksFor(id).OnConnection(domain.ConnectionStateDisconnected, "storage")
			continue
		}
		go func() { _ = cli.Connect(ctx) }()
	}
}

// Reconnect tries one phone again now.
func (m *Manager) Reconnect(ctx context.Context, accountID string) error {
	cli, err := m.EnsureAccountClient(ctx, accountID)
	if err != nil {
		return err
	}
	return cli.Connect(ctx)
}

// --- What comes in ---

func (m *Manager) emitChat(acc *managedAccount, chatID string) {
	d, err := acc.store.GetChat(chatID)
	if err != nil {
		return
	}
	m.Emit(domain.TransportEvent{Type: "chat.updated", AccountID: d.AccountID, Chat: &d.ChatSummary})
}

func (m *Manager) emitAccount(acc *managedAccount) {
	snap := acc.snapshot()
	m.Emit(domain.TransportEvent{Type: "account.updated", Account: &snap})
}

// nameSelf keeps the chat with yourself named and pictured as you are.
func (m *Manager) nameSelf(acc *managedAccount) {
	me := acc.snapshot()
	name := me.DisplayName
	if name == me.PhoneNumber {
		name = ""
	}
	ids, err := acc.store.NameSelf(name, me.AvatarURL)
	if err != nil {
		return
	}
	for _, id := range ids {
		m.emitChat(acc, id)
	}
}

// changed says that so much is new that the list has to be read again.
func (m *Manager) changed(acc *managedAccount) {
	snap := acc.snapshot()
	m.Emit(domain.TransportEvent{Type: "account.updated", Account: &snap})
	m.Emit(domain.TransportEvent{Type: "chats.changed", AccountID: snap.ID})
}

// ensureChat makes the chat a message came for, and asks what a new group is.
func (m *Manager) ensureChat(acc *managedAccount, phone Phone, msg domain.MessageRecord) {
	if acc.store.HasChat(msg.ChatID) {
		return
	}
	push := ""
	if !msg.FromMe {
		push = msg.SenderName
	}
	c := phone.Chat(context.Background(), msg.ChatID, push)
	c.LastActivityAt = msg.CreatedAt
	_ = acc.store.AddChat(c, true)
	if c.IsSelfChat {
		m.nameSelf(acc)
	}
	if c.IsGroup {
		go func() {
			if d, err := phone.Group(context.Background(), msg.ChatID); err == nil && acc.store.PutGroups([]domain.ChatDetails{d}) == nil {
				m.emitChat(acc, msg.ChatID)
			}
		}()
	}
}

func (a *managedAccount) setSync(progress *int) {
	a.mu.Lock()
	a.summary.SyncProgress = progress
	a.mu.Unlock()
}

func (m *Manager) addLiveCallbacks(accountID string, c *ClientCallbacks) {
	with := func(do func(acc *managedAccount)) {
		if acc, err := m.getAccount(accountID); err == nil {
			do(acc)
		}
	}
	m.addStatusCallbacks(accountID, c)
	m.addChannelCallbacks(accountID, c)
	c.OnPaired = func(phone string) { m.paired(accountID, phone) }
	c.OnMe = func(name string) {
		with(func(acc *managedAccount) {
			acc.mu.Lock()
			if name = strings.TrimSpace(name); name == "" || name == acc.summary.DisplayName {
				acc.mu.Unlock()
				return
			}
			acc.summary.DisplayName, acc.summary.Label = name, name
			acc.mu.Unlock()
			m.saveRegistry()
			m.emitAccount(acc)
			m.nameSelf(acc)
		})
	}
	c.OnHistory = func(h store.History, progress int) error {
		acc, err := m.getAccount(accountID)
		if err != nil {
			return err
		}
		lines := acc.store.Lines(waitingText)
		if err := acc.store.AddHistory(h); err != nil {
			return err
		}
		for _, msg := range h.Messages {
			if lines[msg.ID] {
				// Read here already: what stood behind the line isn't new any more
				if line, err := acc.store.GetMessage(msg.ID); err == nil && !msg.FromMe && line.Status == domain.MessageStatusRead {
					msg.Status = line.Status
				}
				// The line in its place gives way, and what it counted for
				_ = acc.store.ReadOne(msg.ChatID, msg.ID)
				if acc.store.UpsertMessage(msg) == nil && !msg.FromMe && msg.Status != domain.MessageStatusRead {
					_ = acc.store.IncrementUnread(msg.ChatID)
				}
			}
		}
		progress = max(0, min(progress, 100))
		acc.mu.Lock()
		if acc.syncTimer != nil {
			acc.syncTimer.Stop()
		}
		acc.summary.SyncProgress = &progress
		if progress == 100 {
			acc.summary.SyncProgress = nil
		}
		// Not every phone says when it is done
		acc.syncTimer = time.AfterFunc(40*time.Second, func() {
			acc.setSync(nil)
			m.settle(acc)
		})
		acc.mu.Unlock()
		m.nameSelf(acc)
		m.changed(acc)
		return nil
	}
	c.OnHeldBack = func(on bool) {
		with(func(acc *managedAccount) {
			acc.mu.Lock()
			on = on || len(acc.pieces) > 0
			same := acc.summary.HeldBack == on
			acc.summary.HeldBack = on
			acc.mu.Unlock()
			if !same {
				m.emitAccount(acc)
			}
		})
	}
	c.OnSettled = func() { with(func(acc *managedAccount) { m.settle(acc) }) }
	c.OnNames = func(names map[string]string) {
		with(func(acc *managedAccount) {
			if acc.store.Rename(names) != nil {
				return
			}
			for id := range names {
				m.emitChat(acc, id)
			}
		})
	}
	c.OnGroups = func(groups []domain.ChatDetails, all bool) {
		with(func(acc *managedAccount) {
			if acc.store.PutGroups(groups) != nil {
				return
			}
			if !all {
				for _, g := range groups {
					acc.place(g.ID)
					m.emitChat(acc, g.ID)
				}
				return
			}
			in := map[string]bool{}
			for _, g := range groups {
				in[g.ID] = true
			}
			ids, _ := acc.store.ChatIDs(true)
			for _, id := range ids {
				if !in[id] {
					_ = acc.store.ChangeExtra(id, func(e *domain.ChatExtra) { e.HasLeft = true })
				}
			}
			m.changed(acc)
			go func() {
				// Groups without messages come only here, maybe after the phone said which are muted
				if !m.settle(acc) {
					return
				}
				m.meet(acc)
				m.oldSounds(acc)
				m.askOnce(acc)
			}()
		})
	}
	c.OnLeft = func(chatID string) {
		with(func(acc *managedAccount) {
			_ = acc.store.ChangeExtra(chatID, func(e *domain.ChatExtra) { e.HasLeft = true })
			m.emitChat(acc, chatID)
		})
	}
	c.OnPicture = func(id string) {
		with(func(acc *managedAccount) {
			_ = os.Remove(acc.avatarFile(id))
			_ = os.Remove(acc.avatarFile(communityPrefix + id))
			if d, err := acc.store.GetChat(id); err == nil && d.AvatarURL != "" {
				// Another address, or the window goes on showing the one it has
				_ = acc.store.SetAvatarURL(id, version(d.AvatarURL, strconv.FormatInt(time.Now().Unix(), 36)))
			}
			m.emitChat(acc, id)
			if id == acc.ownID() {
				go m.ownPicture(acc)
			}
		})
	}
	c.OnStickers = func(news map[string]func(*keptSticker)) { with(func(acc *managedAccount) { acc.keep(news) }) }
	c.OnPlace = func(chatID string) {
		with(func(acc *managedAccount) {
			if acc.place(chatID) {
				m.emitChat(acc, chatID)
				m.emitAccount(acc)
			}
		})
	}
	c.OnStar = func(msgID string, starred bool) {
		with(func(acc *managedAccount) {
			msg, err := acc.store.GetMessage(msgID)
			if err != nil || msg.IsStarred == starred {
				return
			}
			if msg, err = acc.store.StarMessage(msg.ChatID, msgID, starred); err == nil {
				m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: accountID, ChatID: msg.ChatID, Message: &msg})
			}
		})
	}
	c.OnPin = func(chatID, msgID string, pinned bool, until string) {
		with(func(acc *managedAccount) { m.pinned(acc, chatID, msgID, pinned, until) })
	}
	c.OnPersonReceipt = func(chatID string, r store.Receipt) {
		with(func(acc *managedAccount) {
			status, err := acc.store.AddReceipt(chatID, r)
			if err != nil {
				return
			}
			if r.PlayedAt != "" {
				if msg, err := acc.store.GetMessage(r.MessageID); err == nil && msg.VoiceNote != nil && msg.VoiceNote.Listened {
					m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: accountID, ChatID: chatID, Message: &msg})
				}
			}
			m.Emit(domain.TransportEvent{Type: "message.status", AccountID: accountID, ChatID: chatID, MessageID: r.MessageID, Status: status})
			if info, err := acc.store.MessageInfo(chatID, r.MessageID); err == nil {
				m.Emit(domain.TransportEvent{Type: "message.info", AccountID: accountID, ChatID: chatID, MessageID: r.MessageID, Info: &info})
			}
		})
	}
	c.OnReadElsewhere = func(chatID string, read bool, until string, msgIDs []string) {
		with(func(acc *managedAccount) {
			// By the messages, as far as they are here: the time of a receipt is later than theirs
			last := ""
			for _, id := range msgIDs {
				msg, err := acc.store.GetMessage(id)
				if err == nil {
					last = max(last, msg.CreatedAt)
				}
				if err != nil || isLine(msg) {
					m.readLater(acc, id)
				}
			}
			if last != "" {
				until = last
			}
			if read {
				_ = acc.store.MarkReadUntil(chatID, until)
				if last != "" || len(msgIDs) == 0 {
					acc.wasReadTo(chatID, until, last != "")
				}
			}
			_ = acc.store.ChangeExtra(chatID, func(e *domain.ChatExtra) { e.MarkedUnread = !read })
			m.emitChat(acc, chatID)
			m.emitAccount(acc)
		})
	}
	c.OnPlayedElsewhere = func(chatID string, ids []string) {
		with(func(acc *managedAccount) {
			for _, id := range ids {
				m.listened(acc, chatID, id)
			}
		})
	}
	c.OnChatGone = func(chatID string, deleted bool, until string) {
		with(func(acc *managedAccount) {
			defer m.dropFiles(acc)
			if !deleted {
				_ = acc.store.ClearUntil(chatID, until)
			} else if gone, err := acc.store.DeleteChatUntil(chatID, until); err == nil && gone {
				m.Emit(domain.TransportEvent{Type: "chat.removed", AccountID: accountID, ChatID: chatID})
				m.emitAccount(acc)
				return
			}
			m.changed(acc)
		})
	}
	c.OnSameChat = func(oldID string, chat domain.ChatSummary) {
		with(func(acc *managedAccount) {
			acc.moves.Store(oldID, chat.ID)
			if to, ok := acc.readTo.LoadAndDelete(oldID); ok {
				acc.wasReadTo(chat.ID, to.(string), false)
			}
			if !acc.store.HasChat(oldID) {
				return
			}
			if acc.store.MoveChat(oldID, chat) == nil {
				m.Emit(domain.TransportEvent{Type: "chat.removed", AccountID: accountID, ChatID: oldID})
				m.emitChat(acc, chat.ID)
			}
		})
	}
	m.letChangesWait(accountID, c)
	c.OnDisappear = func(chatID string, seconds uint32) {
		with(func(acc *managedAccount) {
			_ = acc.store.ChangeExtra(chatID, func(e *domain.ChatExtra) { e.DisappearAfter = seconds })
		})
	}
}

func (a *managedAccount) place(chatID string) bool {
	phone := a.phone()
	if phone == nil {
		return false
	}
	pinned, archived, muted, until, found := phone.Place(context.Background(), chatID)
	return found && a.store.SetPlace(chatID, pinned, archived, muted, until) == nil
}

// meet finds names for those who are only a number: from what came in since, or their username.
func (m *Manager) meet(acc *managedAccount) {
	phone := acc.phone()
	ids, err := acc.store.Nameless()
	if phone == nil || err != nil || len(ids) == 0 {
		return
	}
	ctx, stop := context.WithTimeout(context.Background(), 5*time.Minute)
	defer stop()
	phone.AskUsernames(ctx, ids)
	names := map[string]string{}
	for _, id := range ids {
		if name := phone.Name(ctx, id); name != "" && !strings.HasPrefix(name, "+") && name != nobody {
			names[id] = name
		}
	}
	if len(names) > 0 && acc.store.Rename(names) == nil {
		m.changed(acc)
	}
}

// settle takes over names, pins and mutes for everything that is here. They come on their
// own path, before or after the chats they belong to.
// It gives back false when the account is being closed.
func (m *Manager) settle(acc *managedAccount) bool {
	if !acc.begin() {
		return false
	}
	defer acc.work.Done()
	phone := acc.phone()
	if phone == nil {
		return true
	}
	ctx := context.Background()
	people, err := acc.store.People()
	if err != nil {
		return true
	}
	names := make(map[string]string, len(people))
	for _, id := range people {
		names[id] = phone.Name(ctx, id)
	}
	_ = acc.store.Rename(names)
	for _, groups := range []bool{false, true} {
		ids, _ := acc.store.ChatIDs(groups)
		for _, id := range ids {
			acc.place(id)
		}
	}
	m.changed(acc)
	return true
}

// withQuotes gives an answer the message it answers, when that one isn't among the others.
func (a *managedAccount) withQuotes(items []domain.MessageRecord) []domain.MessageRecord {
	here := make(map[string]bool, len(items))
	for _, i := range items {
		here[i.ID] = true
	}
	for i := range items {
		id := items[i].ReplyToMessageID
		if id == "" {
			continue
		}
		if here[id] {
			items[i].Quoted = nil
			continue
		}
		if q, err := a.store.GetMessage(id); err == nil {
			q.Quoted = nil
			items[i].Quoted = &q
		}
	}
	return items
}

func (m *Manager) pinned(acc *managedAccount, chatID, msgID string, on bool, until string) {
	changed, err := acc.store.PinMessage(chatID, msgID, on, until)
	if err != nil {
		return
	}
	for _, id := range changed {
		if msg, err := acc.store.GetMessage(id); err == nil {
			m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: msg.AccountID, ChatID: chatID, Message: &msg})
		}
	}
}

// --- What goes out ---

// tellPhone sets something on the phone first: when it refuses, nothing changes here either.
func (a *managedAccount) tellPhone(chatID string, set ChatSetting) error {
	phone := a.phone()
	if phone == nil {
		return nil
	}
	if d, err := a.store.GetChat(chatID); err == nil {
		set.Last = d.LastMessage
	}
	ctx, stop := context.WithTimeout(context.Background(), 12*time.Second)
	defer stop()
	return phone.SetChat(ctx, chatID, set)
}

// listened marks a voice message as heard and shows it, once.
func (m *Manager) listened(acc *managedAccount, chatID, id string) (domain.MessageRecord, bool) {
	news, err := acc.store.SetListened(chatID, id)
	if err != nil || !news {
		return domain.MessageRecord{}, false
	}
	msg, err := acc.store.GetMessage(id)
	if err != nil {
		return msg, false
	}
	m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: msg.AccountID, ChatID: chatID, Message: &msg})
	return msg, true
}

// MarkPlayed is called when somebody's voice message is heard here.
func (m *Manager) MarkPlayed(accountID, chatID, id string) error {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	msg, err := acc.store.GetMessage(id)
	if err != nil {
		return mapStoreErr(err)
	}
	if msg.FromMe || msg.ChatID != chatID {
		return nil // only they can hear it
	}
	if _, news := m.listened(acc, chatID, id); news {
		if phone := acc.phone(); phone != nil {
			go func() { _ = phone.MarkPlayed(context.Background(), chatID, cmp.Or(msg.SenderJID, msg.SenderID), id) }()
		}
	}
	return nil
}

// source finds the message a file address belongs to.
func (m *Manager) source(address string) (*managedAccount, string) {
	u, err := url.Parse(address)
	if err != nil || u.Path != "/api/file" {
		return nil, ""
	}
	acc, err := m.getAccount(u.Query().Get("accountId"))
	if err != nil {
		return nil, ""
	}
	return acc, u.Query().Get("messageId")
}

// ownID is how a message id looks that the window may choose: as WhatsApp's own.
var ownID = regexp.MustCompile(`^3EB0[0-9A-F]{18}$`)

// isOld says whether WhatsApp may have deleted the file of a message by now.
func isOld(createdAt string) bool {
	at, err := time.Parse(time.RFC3339, createdAt)
	return err == nil && time.Since(at) > 14*24*time.Hour
}

// linkWait is how long a message waits for the preview of its link.
const linkWait = 4 * time.Second

// ownLink checks a preview the window gave: its address must be in the text, and its picture be one.
func ownLink(link *domain.LinkPreview, body string) *domain.LinkPreview {
	if link == nil || link.URL == "" || len(link.ThumbURL) > 2<<20 || !strings.Contains(body, strings.TrimPrefix(link.URL, "https://")) {
		return nil
	}
	out := *link
	out.FullURL = ""
	if out.Width, out.Height = media.PictureSize(media.FromDataURL(out.ThumbURL)); out.Width == 0 {
		out.ThumbURL = ""
	}
	return &out
}

// LinkPreview is what an address is about, or nil.
func (m *Manager) LinkPreview(ctx context.Context, address string) *domain.LinkPreview {
	return m.links.Get(ctx, address)
}

// Resend tries a message again that wasn't sent. It keeps its id: if the first try did
// arrive after all, nobody gets it twice.
func (m *Manager) Resend(ctx context.Context, accountID, chatID, messageID string) (domain.MessageRecord, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	msg, err := acc.store.GetMessage(messageID)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	if msg.ChatID != chatID || !msg.FromMe || msg.Deleted || msg.Status != domain.MessageStatusFailed {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "this message isn't waiting to be sent", false)
	}
	input := domain.SendMessageInput{AccountID: accountID, ChatID: chatID, ResendID: messageID, Kind: msg.Kind, Body: msg.Body,
		ReplyToMessageID: msg.ReplyToMessageID, Mentions: msg.Mentions, Forwarded: msg.Forwarded, KeepDraft: true, ViewOnce: msg.ViewOnce != ""}
	if msg.Link != nil {
		input.LinkURL, input.Link = msg.Link.URL, msg.Link
	}
	if msg.Media != nil || msg.VoiceNote != nil {
		f, err := acc.store.MessageFile(messageID)
		if err != nil {
			return domain.MessageRecord{}, mapStoreErr(err)
		}
		if msg.VoiceNote != nil {
			v := *msg.VoiceNote
			v.MediaID, v.URL = f.SHA256, ""
			input.VoiceNote = &v
		} else {
			d := *msg.Media
			d.MediaID, d.FullURL = f.SHA256, ""
			input.Media = &d
		}
		if len(f.Raw) > 0 {
			input.Raw = f.Raw // passed on: it goes as it came, or a sound file would turn into a voice message
		}
	}
	if msg.Poll != nil {
		input.Poll = &domain.SendMessagePollInput{Question: msg.Poll.Question, MultiSelect: msg.Poll.MultiSelect}
		for _, o := range msg.Poll.Options {
			input.Poll.Options = append(input.Poll.Options, o.Label)
		}
	}
	return m.sendLive(ctx, acc, phone, msg.Kind, input)
}

func (m *Manager) sendLive(ctx context.Context, acc *managedAccount, phone Phone, kind domain.MessageKind, input domain.SendMessageInput) (domain.MessageRecord, error) {
	chat, err := acc.store.GetChat(input.ChatID)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	input.DisappearAfter = chat.DisappearAfter
	once := map[domain.MessageKind]string{domain.MessageKindImage: "photo", domain.MessageKindVideo: "video", domain.MessageKindVoice: "voice"}[kind]
	if !input.ViewOnce {
		once = ""
	} else if once == "" || input.Forwarded {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "only photos, videos and voice messages can be opened once", false)
	}
	id := input.ResendID
	if id == "" && ownID.MatchString(input.ClientTempID) && !acc.store.HasMessage(input.ClientTempID) {
		id = input.ClientTempID // the window shows it already
	}
	if id == "" {
		id = phone.NewMessageID()
	}
	file := "/api/file?accountId=" + url.QueryEscape(input.AccountID) + "&messageId=" + id
	msg := domain.MessageRecord{
		ID: id, ChatID: input.ChatID, AccountID: input.AccountID, SenderID: "me", FromMe: true, Kind: kind, Body: input.Body,
		Status: domain.MessageStatusSending, ReplyToMessageID: input.ReplyToMessageID, Reactions: []domain.Reaction{}, CreatedAt: nowISO(),
		MessageExtra: domain.MessageExtra{Mentions: input.Mentions, Forwarded: input.Forwarded, ViewOnce: once},
	}
	if input.Link = ownLink(input.Link, input.Body); input.Link != nil {
		input.LinkURL = ""
	}
	if kind != domain.MessageKindText || !strings.Contains(input.Body, input.LinkURL) {
		input.LinkURL, input.Link = "", nil
	}
	if input.LinkURL != "" {
		input.Link = m.links.Ready(input.LinkURL)
	}
	msg.Link = input.Link
	if input.ReplyToMessageID != "" {
		q, err := acc.message(input.ReplyToMessageID)
		if err == nil {
			if q.ChatID != store.StatusChat {
				q.Raw = acc.store.Raw(q.ID)
			}
			q.Quoted = nil
			input.Quoted = &q
			if q.ChatID != input.ChatID {
				msg.Quoted = &q
			}
		} else if input.ReplyToChatID != "" {
			return domain.MessageRecord{}, mapStoreErr(err)
		}
	}

	// The file: uploaded a moment ago, or from a message that has it already
	mediaID, address := "", ""
	switch {
	case input.VoiceNote != nil:
		v := *input.VoiceNote
		mediaID, address = v.MediaID, v.URL
		input.VoiceNote = &v
		shown := v
		shown.MediaID, shown.URL = id, file
		msg.VoiceNote = &shown
	case input.Media != nil:
		f := *input.Media
		mediaID, address = f.MediaID, f.FullURL
		input.Media = &f
		shown := f
		shown.MediaID, shown.FullURL = id, file
		if !strings.HasPrefix(shown.ThumbURL, "data:") {
			shown.ThumbURL = ""
		}
		input.Thumb = media.FromDataURL(shown.ThumbURL)
		if shown.SoundURL != "" {
			shown.SoundURL = ""
			// Its own time is short: without its sound a sticker is still a sticker
			if at, err := url.Parse(f.SoundURL); err == nil && at.Path == "/api/sticker/sound" && at.Query().Get("accountId") == input.AccountID {
				short, stop := context.WithTimeout(ctx, 10*time.Second)
				if path, mime, err := m.StickerSound(short, input.AccountID, at.Query().Get("id")); err == nil {
					if input.Sound, err = os.ReadFile(path); err == nil {
						input.SoundMime, shown.SoundURL = mime, soundURL(input.AccountID, at.Query().Get("id"))
					}
				}
				stop()
			}
		}
		msg.Media = &shown
	}
	hasFile := input.VoiceNote != nil || input.Media != nil
	hash := ""
	// WhatsApp deletes files after some weeks. An old one goes up again: its old address may lead nowhere
	var again func(context.Context) (path string, err error)
	load := func(from *managedAccount, message string) func(context.Context) (string, error) {
		return func(ctx context.Context) (string, error) {
			path, _, _, err := m.File(ctx, from.snapshot().ID, message)
			if f, err := from.store.MessageFile(message); err == nil {
				hash = f.SHA256
			}
			return path, err
		}
	}
	if hasFile {
		if len(input.Raw) > 0 {
			hash, again = mediaID, load(acc, id)
		} else if from, source := m.source(address); from != nil {
			f, err := from.store.MessageFile(source)
			// One that hasn't gone out itself has only its file
			if err == nil && len(f.Raw) == 0 && from == acc {
				if blob, err := acc.media.FindByHash(f.SHA256); err == nil {
					input.File, _ = os.ReadFile(blob.Path)
				}
			}
			if err != nil || len(f.Raw) == 0 && len(input.File) == 0 {
				return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeNotFound, "the file is no longer here", false)
			}
			input.Raw, hash = f.Raw, f.SHA256
			if old, err := from.store.GetMessage(source); err == nil && isOld(old.CreatedAt) {
				again = load(from, source)
			}
		} else {
			blob, err := acc.media.FindByHash(mediaID)
			if err != nil {
				return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "the file wasn't handed over", false)
			}
			if input.File, err = os.ReadFile(blob.Path); err != nil {
				return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
			}
			hash = blob.SHA256
			if msg.Media != nil && kind == domain.MessageKindImage {
				if small, _, _, err := media.Jpeg(input.File, 72, 60); err == nil {
					msg.Media.PreviewURL = media.DataURL("image/jpeg", small)
				}
			}
		}
	}
	source := input.Body
	if input.Poll != nil {
		source = input.Poll.Question
		msg.Poll = &domain.PollData{Question: input.Poll.Question, MultiSelect: input.Poll.MultiSelect}
		for i, label := range input.Poll.Options {
			msg.Poll.Options = append(msg.Poll.Options, domain.PollOption{ID: "opt-" + string(rune('1'+i)), Label: label, VoterIDs: []string{}})
		}
		msg.Body = input.Poll.Question
	}
	msg.Dir = domain.TextDirection(text.DetectDirection(source))
	msg.Raw = input.Raw // to try again with, if it fails

	finish := func(r SendReceipt) (domain.MessageRecord, error) {
		msg.Status, msg.SenderJID, msg.Raw = domain.MessageStatusSent, r.SenderJID, r.Raw
		if chat, err := acc.store.GetChat(input.ChatID); err == nil && chat.IsSelfChat {
			msg.Status = domain.MessageStatusRead // nobody else will ever answer
		}
		// It may have been delivered before this was written down
		if now, err := acc.store.GetMessage(id); err == nil && (now.Status == domain.MessageStatusDelivered || now.Status == domain.MessageStatusRead) {
			msg.Status = now.Status
		}
		if once != "" {
			markOnce(&msg, once) // it is gone here as well
		}
		if !r.Timestamp.IsZero() {
			msg.CreatedAt = domain.FormatTimestamp(r.Timestamp)
		}
		if err := acc.store.UpsertMessage(msg); err != nil {
			return msg, mapStoreErr(err)
		}
		if once != "" {
			if hash != "" && acc.store.Leave(hash) == nil && acc.store.SetFile(id, "") == nil {
				acc.handed.Delete(hash) // not in ten minutes: now
				m.dropFiles(acc)
			}
			hash = ""
		}
		now, err := acc.store.GetMessage(id)
		if err != nil || hash == "" {
			return now, err
		}
		_ = acc.store.SetFile(id, hash)
		if now.Deleted {
			m.dropFiles(acc)
			return now, nil
		}
		return acc.store.GetMessage(id)
	}
	tell := func(kind string, one domain.MessageRecord) {
		// Its ticks may have changed since it was read
		if now, err := acc.store.GetMessage(id); err == nil {
			one = now
		}
		one = acc.withQuotes([]domain.MessageRecord{one})[0]
		m.Emit(domain.TransportEvent{Type: kind, AccountID: input.AccountID, ChatID: one.ChatID, ClientTempID: input.ClientTempID, Message: &one})
		m.emitChat(acc, one.ChatID)
	}

	if !phone.IsConnected() {
		return domain.MessageRecord{}, errOffline
	}
	if err := acc.store.UpsertMessage(msg); err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	if !input.KeepDraft {
		_ = acc.store.SaveDraft(input.ChatID, "") // not before the words stand somewhere else
	}
	if hash != "" {
		_ = acc.store.SetFile(id, hash)
	}
	stored, err := acc.store.GetMessage(id)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	// Its own time: a closed window doesn't stop a message on its way. Before anybody hears of it: it can be deleted at once
	size := int64(len(input.File))
	if input.Media != nil {
		size = max(size, input.Media.SizeBytes)
	}
	ctx, stop := context.WithTimeout(context.Background(), fileTime(size))
	job, over := m.startSending(input.AccountID, input.ChatID, id, hasFile, stop)
	input.Leaving = func() bool {
		job.wait(ctx)
		return job.leave()
	}
	if input.ResendID != "" {
		tell("message.updated", stored)
	} else {
		tell("message.created", stored)
	}
	go func() {
		defer over()
		var err error
		if again != nil {
			var path string
			if path, err = again(ctx); err == nil {
				input.File, err = os.ReadFile(path)
			}
		}
		if len(input.File) > 0 {
			input.Progress = percent(func(p int) {
				m.Emit(domain.TransportEvent{Type: "message.progress", AccountID: input.AccountID, ChatID: input.ChatID, MessageID: id, Progress: &p})
			})
		}
		// Sent before its preview was there: the message waits a moment for it, and goes without if it takes long
		if input.LinkURL != "" && input.Link == nil {
			short, stop := context.WithTimeout(ctx, linkWait)
			input.Link = m.links.Get(short, input.LinkURL)
			msg.Link = input.Link
			stop()
		}
		var r SendReceipt
		if err == nil {
			r, err = phone.SendMessage(ctx, input, id)
		}
		if err == nil {
			if out, err := finish(r); err == nil {
				tell("message.updated", out)
				return
			}
		}
		if job.stopped() {
			return // deleted: whoever did that says so
		}
		_ = acc.store.Fail(id)
		if out, err := acc.store.GetMessage(id); err == nil {
			tell("message.updated", out)
		}
	}()
	return stored, nil
}

// --- More that can be done with chats ---

func offline() error { return errOffline }

func (m *Manager) withPhone(accountID string) (*managedAccount, Phone, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, nil, err
	}
	phone := acc.phone()
	if phone == nil {
		return acc, nil, offline()
	}
	return acc, phone, nil
}

// Contacts lists the people saved on the phone, by name.
func (m *Manager) Contacts(ctx context.Context, accountID string) ([]domain.Contact, error) {
	_, phone, err := m.withPhone(accountID)
	if err != nil {
		return nil, err
	}
	return phone.Contacts(ctx)
}

// Person tells who somebody is, and which groups both are in.
func (m *Manager) Person(ctx context.Context, accountID, id string) (domain.Person, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.Person{}, err
	}
	p, err := phone.Person(ctx, id)
	if err != nil {
		return domain.Person{}, err
	}
	p.Groups = []domain.PersonGroup{}
	if !p.IsMe {
		if p.Groups, err = acc.store.GroupsWith(id); err != nil {
			return domain.Person{}, mapStoreErr(err)
		}
	}
	return p, nil
}

// StartChat gives the chat with one person, a new one if need be.
func (m *Manager) StartChat(ctx context.Context, accountID, contactID, number string) (domain.ChatDetails, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.ChatDetails{}, err
	}
	if contactID == "" {
		if contactID, err = phone.Find(ctx, number); err != nil {
			return domain.ChatDetails{}, err
		}
	}
	if !acc.store.HasChat(contactID) {
		if err := acc.store.AddChat(phone.Chat(ctx, contactID, ""), false); err != nil {
			return domain.ChatDetails{}, mapStoreErr(err)
		}
	}
	return m.GetChat(accountID, contactID)
}

// UpdateChat changes what is set on a chat by hand.
func (m *Manager) UpdateChat(ctx context.Context, accountID, chatID string, change domain.ChatChange) (domain.ChatSummary, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.ChatSummary{}, err
	}
	if change.IsBlocked != nil {
		phone := acc.phone()
		if phone == nil {
			return domain.ChatSummary{}, offline()
		}
		if err := phone.Block(ctx, chatID, *change.IsBlocked); err != nil {
			return domain.ChatSummary{}, err
		}
	}
	if change.MarkedUnread != nil {
		read := !*change.MarkedUnread
		if err := acc.tellPhone(chatID, ChatSetting{Read: &read}); err != nil {
			return domain.ChatSummary{}, err
		}
	}
	err = acc.store.ChangeExtra(chatID, func(e *domain.ChatExtra) {
		if change.MarkedUnread != nil {
			e.MarkedUnread = *change.MarkedUnread
		}
		if change.IsFavorite != nil {
			e.IsFavorite = *change.IsFavorite
		}
		if change.IsBlocked != nil {
			e.IsBlocked = *change.IsBlocked
		}
		if change.Labels != nil {
			e.Labels = *change.Labels
		}
		if len(change.VoiceSpeed) > 0 {
			e.VoiceSpeed = 0
			_ = json.Unmarshal(change.VoiceSpeed, &e.VoiceSpeed)
		}
	})
	if err != nil {
		return domain.ChatSummary{}, mapStoreErr(err)
	}
	d, err := acc.store.GetChat(chatID)
	if err != nil {
		return domain.ChatSummary{}, mapStoreErr(err)
	}
	m.Emit(domain.TransportEvent{Type: "chat.updated", AccountID: accountID, Chat: &d.ChatSummary})
	return d.ChatSummary, nil
}

// ClearChat takes the messages away on this computer.
func (m *Manager) ClearChat(accountID, chatID string) error {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	m.stopChat(accountID, chatID)
	if err := acc.store.Clear(chatID); err != nil {
		return mapStoreErr(err)
	}
	m.dropFiles(acc)
	m.emitChat(acc, chatID)
	m.emitAccount(acc)
	return nil
}

// DeleteChat takes a chat away here and on the phone.
func (m *Manager) DeleteChat(accountID, chatID string) error {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	if err := acc.tellPhone(chatID, ChatSetting{Deleted: true}); err != nil {
		return err
	}
	m.stopChat(accountID, chatID)
	if err := acc.store.DeleteChat(chatID); err != nil {
		return mapStoreErr(err)
	}
	m.dropFiles(acc)
	m.Emit(domain.TransportEvent{Type: "chat.removed", AccountID: accountID, ChatID: chatID})
	m.emitAccount(acc)
	return nil
}

// LeaveGroup leaves; what was written stays.
func (m *Manager) LeaveGroup(ctx context.Context, accountID, chatID string) error {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return err
	}
	if err := phone.Leave(ctx, chatID); err != nil {
		return err
	}
	_ = acc.store.ChangeExtra(chatID, func(e *domain.ChatExtra) { e.HasLeft = true })
	m.emitChat(acc, chatID)
	return nil
}

// SetMember changes somebody's part in a group; no role takes them out.
func (m *Manager) SetMember(ctx context.Context, accountID, chatID, person string, role *string) (domain.ChatDetails, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.ChatDetails{}, err
	}
	if err := phone.SetMember(ctx, chatID, person, role); err != nil {
		return domain.ChatDetails{}, err
	}
	if d, err := phone.Group(ctx, chatID); err == nil {
		_ = acc.store.PutGroups([]domain.ChatDetails{d})
	}
	m.emitChat(acc, chatID)
	return m.GetChat(accountID, chatID)
}

// PinMessage pins one message for everybody in the chat.
func (m *Manager) PinMessage(ctx context.Context, accountID, chatID, msgID string, on bool) (domain.MessageRecord, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	msg, err := acc.store.GetMessage(msgID)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	if err := phone.PinMessage(ctx, chatID, msg.Sender(), msg.FromMe, msgID, on); err != nil {
		return domain.MessageRecord{}, err
	}
	m.pinned(acc, chatID, msgID, on, domain.FormatTimestamp(time.Now().Add(pinFor)))
	return acc.store.GetMessage(msgID)
}

// MessageInfo says who got a message, and when.
func (m *Manager) MessageInfo(accountID, chatID, msgID string) (domain.MessageInfo, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.MessageInfo{}, err
	}
	info, err := acc.store.MessageInfo(chatID, msgID)
	return info, mapStoreErr(err)
}

func direction(s string) domain.TextDirection { return domain.TextDirection(text.DetectDirection(s)) }
