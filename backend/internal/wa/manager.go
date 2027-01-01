package wa

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"

	"github.com/omar-ezeldin/lanner/backend/internal/backup"
	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/links"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
	"github.com/omar-ezeldin/lanner/backend/internal/text"
)

const (
	defaultAppVersion = "0.2.0-canary.3"
	defaultChannel    = domain.UpdateChannelCanary
	registryFileName  = "accounts.json"
)

var safeAccountIDRegex = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

// QRCodeEvent represents a single event emitted during WhatsApp QR or phone pairing.
type QRCodeEvent struct {
	Event string `json:"event"` // "code" | "success" | "timeout" | "error"
	Code  string `json:"code,omitempty"`
	Error string `json:"error,omitempty"`
}

// SendReceipt is returned by AccountClient.SendMessage on acceptance.
type SendReceipt struct {
	MessageID string
	Timestamp time.Time
	SenderJID string
	Raw       []byte
}

// ClientCallbacks receives inbound WhatsApp events from an AccountClient.
type ClientCallbacks struct {
	OnConnection func(state domain.ConnectionState, reason string)
	OnChat       func(chat domain.ChatSummary)
	OnMessage    func(msg domain.MessageRecord) error // an error only when it has to come again
	// by: every address of whoever did it. Empty: one of your own devices, which only cleans up for you
	OnMessageEdited  func(chatID, msgID, newText, editedAt string, who []domain.Mention, by []string)
	OnMessageDeleted func(chatID, msgID, scope string, by []string)
	OnReaction       func(chatID, msgID string, r domain.Reaction)
	OnPollVote       func(chatID, pollMsgID, voterID string, selectedOptionHashes [][]byte)
	OnReceipt        func(chatID string, msgIDs []string, status domain.MessageStatus)
	OnPresence       func(chatID, participantID, participantName string, state domain.PresenceState, lastSeenAt string)

	OnPaired          func(phone string)
	OnMe              func(name string)
	OnHistory         func(h store.History, progress int) error
	OnHeldBack        func(on bool) // new messages can't be stored now, or can again
	OnSettled         func()        // names, pins and mutes from the phone are there
	OnNames           func(names map[string]string)
	OnGroups          func(groups []domain.ChatDetails, all bool)
	OnLeft            func(chatID string)
	OnPicture         func(id string)
	OnPlace           func(chatID string)
	OnStickers        func(news map[string]func(*keptSticker)) // favorites, and the ones used lately
	OnStar            func(msgID string, starred bool)
	OnPin             func(chatID, msgID string, pinned bool, until string) // "" is without an end
	OnPersonReceipt   func(chatID string, r store.Receipt)
	OnReadElsewhere   func(chatID string, read bool, until string, msgIDs []string) // until: what is newer stays; or the messages it was about
	OnPlayedElsewhere func(chatID string, msgIDs []string)
	OnChatGone        func(chatID string, deleted bool, until string)
	OnSameChat        func(oldID string, chat domain.ChatSummary)
	OnDisappear       func(chatID string, seconds uint32)
	OnStatus          func(posts []domain.StatusPost)
	OnStatusGone      func(id string)
	OnPost            func(channelID string, p domain.ChannelPost)
	OnPostGone        func(channelID, id string)
	OnChannels        func()                                      // which ones are followed changed on another device
	OnStatusSeen      func(ids []string, by *domain.StatusViewer) // nobody: watched on another device of the account
}

// AccountClient abstracts a single linked WhatsApp account session.
// Implementations include WhatsmeowAdapter (live) and deterministic fakes (tests).
type AccountClient interface {
	Connect(ctx context.Context) error
	Disconnect() error
	PairQR(ctx context.Context) (<-chan QRCodeEvent, error)
	PairPhone(ctx context.Context, phone string) (string, error)
	SendMessage(ctx context.Context, input domain.SendMessageInput, msgID string) (SendReceipt, error)
	EditMessage(ctx context.Context, chatJID, msgID, text string, mentions []domain.Mention) (time.Time, error)
	DeleteMessage(ctx context.Context, chatJID, msgID string) error
	SendReaction(ctx context.Context, chatJID, senderJID string, fromMe bool, msgID, emoji string) error
	VotePoll(ctx context.Context, chatJID, senderJID string, fromMe bool, msgID string, optionLabels []string) error
	SendPresence(ctx context.Context, chatJID string, state domain.OutboundPresenceState) error
	IsConnected() bool
	Close() error
}

// WALCheckpointer is optionally implemented by AccountClients owning a SQLite DB
// (such as whatsmeow.db) so Manager.CheckpointAll can truncate all WAL files.
type WALCheckpointer interface {
	Checkpoint() error
}

// ClientFactory constructs an AccountClient for a single isolated account directory.
type ClientFactory func(ctx context.Context, accountID, accountDir string, callbacks ClientCallbacks) (AccountClient, error)

// AccountConfig defines metadata for creating a new isolated account workspace.
type AccountConfig struct {
	ID              string                 `json:"id"`
	Label           string                 `json:"label"`
	DisplayName     string                 `json:"displayName"`
	PhoneNumber     string                 `json:"phoneNumber"`
	AccentColor     string                 `json:"accentColor"`
	AvatarColor     string                 `json:"avatarColor"`
	AvatarURL       string                 `json:"avatarUrl,omitempty"`
	ConnectionState domain.ConnectionState `json:"connectionState,omitempty"`
	LastSyncedAt    string                 `json:"lastSyncedAt,omitempty"`
}

type accountRegistry struct {
	Accounts []AccountConfig `json:"accounts"`
}

type managedAccount struct {
	votes    sync.Mutex // a vote says the whole choice, so the next one waits
	sharper  sync.Mutex // one sharp file after the other
	pieces   []func()   // of the history, that couldn't be stored yet; under mu
	handed   sync.Map   // file -> when it was handed over for a message that isn't written down yet
	dropping sync.Mutex
	uploads  atomic.Int32
	mu       sync.RWMutex
	summary  domain.AccountSummary
	store    *store.AccountStore
	media    *media.Cache
	client   AccountClient
	dir      string
	shelf    shelf

	syncTimer *time.Timer
	readsMu   sync.Mutex // the senders are told once
	later     later
	// Ticks, reads and "deleted for me": there are many of them, and they must not push a take-back out
	small  later
	readTo sync.Map // chat -> how far it was read on the phone
	moves  sync.Map // the address a chat had -> the one it has

	channelsAt     atomic.Int64 // when WhatsApp was last asked which ones are followed
	channelsFilled atomic.Bool

	// Work on the whole database that closing waits for
	work    sync.WaitGroup
	closing bool
}

// begin counts one more piece of work; false when the account is being closed.
func (a *managedAccount) begin() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.closing {
		a.work.Add(1)
	}
	return !a.closing
}

func (a *managedAccount) snapshot() domain.AccountSummary {
	a.mu.RLock()
	s := a.summary
	a.mu.RUnlock()
	if unread, err := a.store.UnreadTotal(); err == nil {
		s.UnreadTotal = unread
	}
	return s
}

func (a *managedAccount) setConnection(state domain.ConnectionState) domain.AccountSummary {
	a.mu.Lock()
	a.summary.ConnectionState = state
	if state == domain.ConnectionStateConnected {
		a.summary.LastSyncedAt = nowISO()
	}
	s := a.summary
	a.mu.Unlock()
	if unread, err := a.store.UnreadTotal(); err == nil {
		s.UnreadTotal = unread
	}
	return s
}

func (a *managedAccount) getClient() AccountClient {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.client
}

// Option customizes a Manager instance.
type Option func(*Manager)

// WithClientFactory configures the factory used to instantiate WhatsApp clients per account.
func WithClientFactory(factory ClientFactory) Option {
	return func(m *Manager) {
		m.clientFactory = factory
	}
}

// WithAppVersion overrides the reported application version and update channel.
func WithAppVersion(version string, channel domain.UpdateChannel) Option {
	return func(m *Manager) {
		if strings.TrimSpace(version) != "" {
			m.appVersion = strings.TrimSpace(version)
		}
		if channel == domain.UpdateChannelStable || channel == domain.UpdateChannelCanary {
			m.channel = channel
		}
	}
}

// Manager coordinates multiple strictly isolated WhatsApp accounts, each with its own
// <dataDir>/accounts/<accountId>/{whatsmeow.db,messages.db,media/} directory.
type Manager struct {
	links interface {
		Get(ctx context.Context, address string) *domain.LinkPreview
		Ready(address string) *domain.LinkPreview
	}
	dataDir       string
	appVersion    string
	channel       domain.UpdateChannel
	clientFactory ClientFactory

	mu           sync.RWMutex
	accounts     map[string]*managedAccount
	accountOrder []string
	closed       bool

	seq       atomic.Int64
	subsMu    sync.RWMutex
	nextSubID int
	subs      map[int]func(domain.TransportEvent)

	live
}

// NewManager opens dataDir, loads any persisted account workspaces, and returns a Manager.
func NewManager(dataDir string, opts ...Option) (*Manager, error) {
	if strings.TrimSpace(dataDir) == "" {
		return nil, domain.NewTransportError(domain.ErrCodeValidation, "dataDir is required", false)
	}
	absDir, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, fmt.Errorf("wa: resolve dataDir: %w", err)
	}
	if err := os.MkdirAll(filepath.Join(absDir, "accounts"), 0o700); err != nil {
		return nil, fmt.Errorf("wa: mkdir accounts dir: %w", err)
	}

	m := &Manager{
		dataDir:    absDir,
		appVersion: defaultAppVersion,
		channel:    defaultChannel,
		accounts:   make(map[string]*managedAccount),
		links:      links.New(),
		subs:       make(map[int]func(domain.TransportEvent)),
	}
	m.over = make(chan struct{})
	for _, opt := range opts {
		if opt != nil {
			opt(m)
		}
	}

	m.loadSettings()
	if err := m.loadRegistry(); err != nil {
		_ = m.Close()
		return nil, err
	}
	go m.endMutes()
	return m, nil
}

// DataDir returns the absolute root data directory.
func (m *Manager) DataDir() string { return m.dataDir }

// AppVersion returns the daemon app version.
func (m *Manager) AppVersion() string { return m.appVersion }

// Channel returns the configured release channel.
func (m *Manager) Channel() domain.UpdateChannel { return m.channel }

// LastSeq returns the latest emitted TransportEvent sequence number.
func (m *Manager) LastSeq() int64 { return m.seq.Load() }

// Subscribe registers a listener for real-time TransportEvents and returns an unsubscribe func.
func (m *Manager) Subscribe(listener func(domain.TransportEvent)) func() {
	if listener == nil {
		return func() {}
	}
	m.subsMu.Lock()
	id := m.nextSubID
	m.nextSubID++
	m.subs[id] = listener
	m.subsMu.Unlock()

	return func() {
		m.subsMu.Lock()
		delete(m.subs, id)
		m.subsMu.Unlock()
	}
}

// Emit stamps evt with a monotonic sequence number and timestamp, then fans it out to all subscribers.
func (m *Manager) Emit(evt domain.TransportEvent) domain.TransportEvent {
	evt.Seq = m.seq.Add(1)
	if evt.EmittedAt == "" {
		evt.EmittedAt = nowISO()
	}

	m.subsMu.RLock()
	listeners := make([]func(domain.TransportEvent), 0, len(m.subs))
	for _, fn := range m.subs {
		listeners = append(listeners, fn)
	}
	m.subsMu.RUnlock()

	for _, fn := range listeners {
		fn(evt)
	}
	return evt
}

// --- Account CRUD & Isolation ---

// CreateAccount creates (or opens if already registered) an isolated account workspace.
func (m *Manager) CreateAccount(cfg AccountConfig) (domain.AccountSummary, error) {
	if !safeAccountIDRegex.MatchString(cfg.ID) || strings.Contains(cfg.ID, "..") {
		return domain.AccountSummary{}, domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("invalid account id %q", cfg.ID), false)
	}
	if strings.TrimSpace(cfg.Label) == "" {
		cfg.Label = cfg.ID
	}
	if strings.TrimSpace(cfg.DisplayName) == "" {
		cfg.DisplayName = cfg.Label
	}
	if cfg.AccentColor == "" {
		cfg.AccentColor = "#10B981"
	}
	if cfg.AvatarColor == "" {
		cfg.AvatarColor = "#162922"
	}
	if cfg.ConnectionState == "" {
		cfg.ConnectionState = domain.ConnectionStateDisconnected
	}

	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return domain.AccountSummary{}, domain.NewTransportError(domain.ErrCodeDisconnected, "manager is closed", false)
	}
	if existing, ok := m.accounts[cfg.ID]; ok {
		snap := existing.snapshot()
		m.mu.Unlock()
		return snap, nil
	}

	acc, err := m.openManagedAccountLocked(cfg)
	if err != nil {
		m.mu.Unlock()
		return domain.AccountSummary{}, err
	}
	m.accounts[cfg.ID] = acc
	m.accountOrder = append(m.accountOrder, cfg.ID)
	err = m.saveRegistryLocked()
	snap := acc.snapshot()
	m.mu.Unlock()

	if err != nil {
		return domain.AccountSummary{}, domain.NewTransportError(domain.ErrCodeStorage, fmt.Sprintf("persist account registry: %v", err), false)
	}

	m.Emit(domain.TransportEvent{
		Type:    "account.updated",
		Account: &snap,
	})
	return snap, nil
}

// AttachClient binds a pre-built AccountClient to an account (primarily for testing / custom adapters).
func (m *Manager) AttachClient(accountID string, client AccountClient) error {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	acc.mu.Lock()
	old := acc.client
	acc.client = client
	acc.mu.Unlock()

	if old != nil && old != client {
		_ = old.Close()
	}
	if client != nil && client.IsConnected() {
		snap := acc.setConnection(domain.ConnectionStateConnected)
		m.Emit(domain.TransportEvent{
			Type:      "account.connection",
			AccountID: accountID,
			State:     string(domain.ConnectionStateConnected),
		})
		m.Emit(domain.TransportEvent{
			Type:    "account.updated",
			Account: &snap,
		})
	}
	return nil
}

// comeAgain keeps an error only if the same message can be stored later.
func comeAgain(err error) error {
	if store.MayPass(err) {
		return err
	}
	return nil
}

// CallbacksFor returns the inbound ClientCallbacks wired to accountID's store and event bus.
func (m *Manager) CallbacksFor(accountID string) ClientCallbacks {
	c := m.messageCallbacks(accountID)
	m.addLiveCallbacks(accountID, &c)
	return c
}

func (m *Manager) messageCallbacks(accountID string) ClientCallbacks {
	return ClientCallbacks{
		OnConnection: func(state domain.ConnectionState, reason string) {
			acc, err := m.getAccount(accountID)
			if err != nil {
				return
			}
			acc.mu.Lock()
			acc.summary.Problem = reason
			acc.mu.Unlock()
			snap := acc.setConnection(state)
			if state != domain.ConnectionStateConnected {
				_ = acc.store.NobodyOnline()
			}
			m.Emit(domain.TransportEvent{
				Type:      "account.connection",
				AccountID: accountID,
				State:     string(state),
				Reason:    reason,
			})
			m.Emit(domain.TransportEvent{
				Type:    "account.updated",
				Account: &snap,
			})
			if state == domain.ConnectionStateConnected {
				go m.ownPicture(acc)
				go m.tellReads(acc)
			}
		},
		OnChat: func(chat domain.ChatSummary) {
			acc, err := m.getAccount(accountID)
			if err != nil {
				return
			}
			chat.AccountID = accountID
			if err := acc.store.UpsertChat(chat); err != nil {
				return
			}
			if details, err := acc.store.GetChat(chat.ID); err == nil {
				cs := details.ChatSummary
				m.Emit(domain.TransportEvent{
					Type:      "chat.updated",
					AccountID: accountID,
					Chat:      &cs,
				})
			}
		},
		OnMessage: func(msg domain.MessageRecord) error {
			acc, err := m.getAccount(accountID)
			if err != nil {
				return nil
			}
			msg.AccountID = accountID
			if msg.Reactions == nil {
				msg.Reactions = []domain.Reaction{}
			}
			if msg.Dir == "" {
				source := msg.Body
				if source == "" && msg.Poll != nil {
					source = msg.Poll.Question
				}
				if source == "" && msg.Media != nil {
					source = msg.Media.Caption
				}
				msg.Dir = domain.TextDirection(text.DetectDirection(source))
			}
			if msg.CreatedAt == "" {
				msg.CreatedAt = nowISO()
			}
			// The server repeats what it isn't sure arrived
			before, err := acc.store.GetMessage(msg.ID)
			instead := err == nil && before.Kind == domain.MessageKindSystem && before.Body == waitingText && msg.Body != waitingText
			if err == nil && !instead {
				return nil
			}
			if store.MayPass(err) {
				return err
			}
			if phone := acc.phone(); phone != nil {
				m.ensureChat(acc, phone, msg)
			}
			if !acc.store.HasChat(msg.ChatID) {
				title := msg.SenderName
				if title == "" {
					title = msg.ChatID
				}
				if err := acc.store.UpsertChat(domain.ChatSummary{
					ID:             msg.ChatID,
					AccountID:      accountID,
					Title:          title,
					IsGroup:        strings.HasSuffix(msg.ChatID, "@g.us"),
					AvatarColor:    "#1F2E28",
					LastActivityAt: msg.CreatedAt,
				}); store.MayPass(err) {
					return err
				}
			}
			put := acc.store.UpsertMessage
			// The line in its place was counted already
			if !msg.FromMe && (!instead || before.Status == domain.MessageStatusRead) {
				put = acc.store.AddUnread
			}
			if err := put(msg); err != nil {
				return comeAgain(err)
			}
			if msg.FromMe {
				// Whoever answers on the phone has read it there
				_ = acc.store.MarkReadUntil(msg.ChatID, msg.CreatedAt)
				_ = acc.store.ChangeExtra(msg.ChatID, func(e *domain.ChatExtra) { e.MarkedUnread = false })
			}
			stored, err := acc.store.GetMessage(msg.ID)
			if err != nil {
				stored = msg
			}
			stored = acc.withQuotes([]domain.MessageRecord{stored})[0]
			m.Emit(domain.TransportEvent{
				Type:      "message.created",
				AccountID: accountID,
				ChatID:    stored.ChatID,
				Message:   &stored,
			})
			if instead {
				m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: accountID, ChatID: stored.ChatID, Message: &stored})
			}
			if details, err := acc.store.GetChat(stored.ChatID); err == nil {
				cs := details.ChatSummary
				m.Emit(domain.TransportEvent{
					Type:      "chat.updated",
					AccountID: accountID,
					Chat:      &cs,
				})
			}
			snap := acc.snapshot()
			m.Emit(domain.TransportEvent{
				Type:    "account.updated",
				Account: &snap,
			})
			return nil
		},
		OnMessageEdited: func(chatID, msgID, newText, editedAt string, who []domain.Mention, by []string) {
			acc, err := m.getAccount(accountID)
			if err != nil || !acc.mayChange(chatID, msgID, by, false) {
				return
			}
			// The newest one counts, not the one that came last
			// Both times are WhatsApp's, so no clock of a phone or a computer decides
			if old, err := acc.store.GetMessage(msgID); err == nil && isAfter(old.EditedAt, editedAt) {
				return
			}
			updated, err := acc.store.EditMessageAt(chatID, msgID, newText, editedAt)
			if err != nil {
				return
			}
			if len(who) > 0 && acc.store.SetMentions(msgID, who) == nil {
				updated.Mentions = who
			}
			m.Emit(domain.TransportEvent{
				Type:      "message.updated",
				AccountID: accountID,
				ChatID:    chatID,
				Message:   &updated,
			})
			if details, err := acc.store.GetChat(chatID); err == nil {
				cs := details.ChatSummary
				m.Emit(domain.TransportEvent{
					Type:      "chat.updated",
					AccountID: accountID,
					Chat:      &cs,
				})
			}
		},
		OnMessageDeleted: func(chatID, msgID, scope string, by []string) {
			acc, err := m.getAccount(accountID)
			if err != nil || len(by) > 0 && !acc.mayChange(chatID, msgID, by, true) {
				return
			}
			if scope == "" {
				scope = "everyone"
			}
			if scope == "me" {
				_ = acc.store.ReadOne(chatID, msgID) // nothing left to read
			}
			updated, err := acc.store.DeleteMessage(chatID, msgID, scope)
			if err != nil {
				return
			}
			m.dropFiles(acc)
			m.Emit(domain.TransportEvent{
				Type:      "message.deleted",
				AccountID: accountID,
				ChatID:    chatID,
				MessageID: msgID,
				Scope:     scope,
				Message:   &updated,
			})
			if details, err := acc.store.GetChat(chatID); err == nil {
				cs := details.ChatSummary
				m.Emit(domain.TransportEvent{
					Type:      "chat.updated",
					AccountID: accountID,
					Chat:      &cs,
				})
			}
			if scope == "me" {
				m.emitAccount(acc) // the number beside the clock
			}
		},
		OnReaction: func(chatID, msgID string, r domain.Reaction) {
			acc, err := m.getAccount(accountID)
			if err != nil {
				return
			}
			updated, err := acc.store.SetReaction(msgID, r)
			if err != nil {
				return
			}
			m.reacted(acc, accountID, &updated)
		},
		OnPollVote: func(chatID, pollMsgID, voterID string, selectedOptionHashes [][]byte) {
			acc, err := m.getAccount(accountID)
			if err != nil {
				return
			}
			updated, err := acc.store.ApplyPollVoteHashes(chatID, pollMsgID, voterID, selectedOptionHashes)
			if err != nil {
				return
			}
			m.Emit(domain.TransportEvent{
				Type:      "message.updated",
				AccountID: accountID,
				ChatID:    chatID,
				Message:   &updated,
			})
		},
		OnReceipt: func(chatID string, msgIDs []string, status domain.MessageStatus) {
			acc, err := m.getAccount(accountID)
			if err != nil {
				return
			}
			for _, id := range msgIDs {
				if err := acc.store.UpdateMessageStatus(chatID, id, status); err == nil {
					m.Emit(domain.TransportEvent{
						Type:      "message.status",
						AccountID: accountID,
						ChatID:    chatID,
						MessageID: id,
						Status:    status,
					})
				}
			}
		},
		OnPresence: func(chatID, participantID, participantName string, state domain.PresenceState, lastSeenAt string) {
			acc, err := m.getAccount(accountID)
			if err != nil {
				return
			}
			if acc.store.HasChat(chatID) {
				_ = acc.store.SetChatPresence(chatID, state, lastSeenAt)
			}
			m.Emit(domain.TransportEvent{
				Type:            "typing.changed",
				AccountID:       accountID,
				ChatID:          chatID,
				ParticipantID:   participantID,
				ParticipantName: participantName,
				State:           string(state),
				LastSeenAt:      lastSeenAt,
			})
		},
	}
}

// EnsureAccountClient initializes an AccountClient via ClientFactory if not already attached.
func (m *Manager) EnsureAccountClient(ctx context.Context, accountID string) (AccountClient, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, err
	}
	acc.mu.RLock()
	existing := acc.client
	acc.mu.RUnlock()
	if existing != nil {
		return existing, nil
	}
	if m.clientFactory == nil {
		return nil, domain.NewTransportError(domain.ErrCodeDisconnected, "no WhatsApp client factory configured", false)
	}
	client, err := m.clientFactory(ctx, accountID, acc.dir, m.CallbacksFor(accountID))
	if err != nil {
		return nil, domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("create WhatsApp client: %v", err), true)
	}
	acc.mu.Lock()
	if acc.client != nil {
		old := client
		existing = acc.client
		acc.mu.Unlock()
		_ = old.Close()
		return existing, nil
	}
	acc.client = client
	acc.mu.Unlock()
	return client, nil
}

// RemoveAccount disconnects, closes, and removes an account from the registry (keeping files on disk unless removed separately).
func (m *Manager) RemoveAccount(accountID string) error {
	m.mu.Lock()
	acc, ok := m.accounts[accountID]
	if !ok {
		m.mu.Unlock()
		return domain.NewTransportError(domain.ErrCodeNotFound, fmt.Sprintf("account %q not found", accountID), false)
	}
	delete(m.accounts, accountID)
	nextOrder := make([]string, 0, len(m.accountOrder))
	for _, id := range m.accountOrder {
		if id != accountID {
			nextOrder = append(nextOrder, id)
		}
	}
	m.accountOrder = nextOrder
	err := m.saveRegistryLocked()
	m.mu.Unlock()

	closeManagedAccount(acc)
	if err != nil {
		return domain.NewTransportError(domain.ErrCodeStorage, fmt.Sprintf("update account registry: %v", err), false)
	}
	return nil
}

// PairQR starts QR pairing for accountID and returns the QR event stream.
func (m *Manager) PairQR(ctx context.Context, accountID string) (<-chan QRCodeEvent, error) {
	cli, err := m.EnsureAccountClient(ctx, accountID)
	if err != nil {
		return nil, err
	}
	return cli.PairQR(ctx)
}

// PairPhone initiates phone-number pairing for accountID and returns the 8-char pairing code.
func (m *Manager) PairPhone(ctx context.Context, accountID, phone string) (string, error) {
	cli, err := m.EnsureAccountClient(ctx, accountID)
	if err != nil {
		return "", err
	}
	return cli.PairPhone(ctx, phone)
}

// --- Read & Write Operations matching Transport Contract ---

// ListAccounts returns summaries for all registered accounts in stable order.
func (m *Manager) ListAccounts() []domain.AccountSummary {
	m.mu.RLock()
	accs := make([]*managedAccount, 0, len(m.accountOrder))
	for _, id := range m.accountOrder {
		if acc, ok := m.accounts[id]; ok {
			accs = append(accs, acc)
		}
	}
	m.mu.RUnlock()

	out := make([]domain.AccountSummary, 0, len(accs))
	for _, acc := range accs {
		out = append(out, acc.snapshot())
	}
	return out
}

// GetAccount returns the summary for a single account.
func (m *Manager) GetAccount(accountID string) (domain.AccountSummary, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.AccountSummary{}, err
	}
	return acc.snapshot(), nil
}

// GetStore exposes an account's isolated SQLite store.
func (m *Manager) GetStore(accountID string) (*store.AccountStore, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, err
	}
	return acc.store, nil
}

// GetMediaCache exposes an account's isolated content-addressed media cache.
func (m *Manager) GetMediaCache(accountID string) (*media.Cache, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, err
	}
	return acc.media, nil
}

// BootstrapSnapshot returns the initial state snapshot for connecting frontends.
func (m *Manager) BootstrapSnapshot() domain.BootstrapSnapshot {
	accounts := m.ListAccounts()
	var active *string
	if len(accounts) > 0 {
		id := accounts[0].ID
		active = &id
	}
	return domain.BootstrapSnapshot{
		Accounts:        accounts,
		ActiveAccountID: active,
		AppVersion:      m.appVersion,
		Channel:         m.channel,
		LastSeq:         m.LastSeq(),
	}
}

// ListChats returns filtered chats for an account.
func (m *Manager) ListChats(accountID string, filter domain.ChatFilter, cursor string, limit int) ([]domain.ChatSummary, string, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, "", err
	}
	items, next, err := acc.store.ListChats(filter, cursor, limit)
	if err != nil {
		return nil, "", mapStoreErr(err)
	}
	if items == nil {
		items = []domain.ChatSummary{}
	}
	return items, next, nil
}

// GetChat returns detailed chat info and participants.
func (m *Manager) GetChat(accountID, chatID string) (domain.ChatDetails, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.ChatDetails{}, err
	}
	d, err := acc.store.GetChat(chatID)
	if err != nil {
		return domain.ChatDetails{}, mapStoreErr(err)
	}
	if d.Participants == nil {
		d.Participants = []domain.ChatParticipant{}
	}
	if d.PhoneNumber == "" {
		d.PhoneNumber = numberOf(chatID)
	}
	if phone := acc.phone(); phone != nil && !d.IsGroup {
		go phone.Watch(context.Background(), chatID)
	}
	return d, nil
}

// TogglePin updates or toggles a chat's pinned flag and emits chat.updated.
func (m *Manager) TogglePin(accountID, chatID string, pinned *bool) (domain.ChatSummary, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.ChatSummary{}, err
	}
	if pinned == nil {
		now, err := acc.store.GetChat(chatID)
		if err != nil {
			return domain.ChatSummary{}, mapStoreErr(err)
		}
		want := !now.IsPinned
		pinned = &want
	}
	if err := acc.tellPhone(chatID, ChatSetting{Pinned: pinned}); err != nil {
		return domain.ChatSummary{}, err
	}
	chat, err := acc.store.SetChatPin(chatID, pinned)
	if err != nil {
		return domain.ChatSummary{}, mapStoreErr(err)
	}
	m.Emit(domain.TransportEvent{
		Type:      "chat.updated",
		AccountID: accountID,
		Chat:      &chat,
	})
	return chat, nil
}

// ToggleArchive updates or toggles a chat's archived flag and emits chat.updated & account.updated.
func (m *Manager) ToggleArchive(accountID, chatID string, archived *bool) (domain.ChatSummary, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.ChatSummary{}, err
	}
	if archived == nil {
		now, err := acc.store.GetChat(chatID)
		if err != nil {
			return domain.ChatSummary{}, mapStoreErr(err)
		}
		want := !now.IsArchived
		archived = &want
	}
	if err := acc.tellPhone(chatID, ChatSetting{Archived: archived}); err != nil {
		return domain.ChatSummary{}, err
	}
	chat, err := acc.store.SetChatArchive(chatID, archived)
	if err != nil {
		return domain.ChatSummary{}, mapStoreErr(err)
	}
	m.Emit(domain.TransportEvent{
		Type:      "chat.updated",
		AccountID: accountID,
		Chat:      &chat,
	})
	snap := acc.snapshot()
	m.Emit(domain.TransportEvent{
		Type:    "account.updated",
		Account: &snap,
	})
	return chat, nil
}

// ToggleMute updates or toggles a chat's mute state and emits chat.updated.
func (m *Manager) ToggleMute(accountID, chatID string, muted *bool, mutedUntil *string) (domain.ChatSummary, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.ChatSummary{}, err
	}
	if muted == nil {
		now, err := acc.store.GetChat(chatID)
		if err != nil {
			return domain.ChatSummary{}, mapStoreErr(err)
		}
		want := !now.IsMuted
		muted = &want
	}
	set := ChatSetting{Muted: muted}
	if mutedUntil != nil {
		if until, err := time.Parse(time.RFC3339, *mutedUntil); err == nil {
			set.MutedUntil = &until
		}
	}
	if err := acc.tellPhone(chatID, set); err != nil {
		return domain.ChatSummary{}, err
	}
	chat, err := acc.store.SetChatMute(chatID, muted, mutedUntil)
	if err != nil {
		return domain.ChatSummary{}, mapStoreErr(err)
	}
	m.Emit(domain.TransportEvent{
		Type:      "chat.updated",
		AccountID: accountID,
		Chat:      &chat,
	})
	return chat, nil
}

// MarkRead clears unread count for a chat and emits chat.updated & account.updated.
func (m *Manager) MarkRead(accountID, chatID, upToMessageID string) error {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	unread, _ := acc.store.UnreadIncoming(chatID)
	if err := acc.store.MarkRead(chatID, upToMessageID); err != nil {
		return mapStoreErr(err)
	}
	_ = acc.store.ChangeExtra(chatID, func(e *domain.ChatExtra) { e.MarkedUnread = false })
	// Only of what was read: not of the newer ones
	still, _ := acc.store.UnreadIncoming(chatID)
	unread = slices.DeleteFunc(unread, func(u store.Unread) bool { return slices.Contains(still, u) })
	// Kept until the senders know: there may be no connection now
	if !m.Quiet() {
		_ = acc.store.KeepReads(chatID, unread)
		go m.tellReads(acc)
	}
	if details, err := acc.store.GetChat(chatID); err == nil {
		cs := details.ChatSummary
		m.Emit(domain.TransportEvent{
			Type:      "chat.updated",
			AccountID: accountID,
			Chat:      &cs,
		})
	}
	snap := acc.snapshot()
	m.Emit(domain.TransportEvent{
		Type:    "account.updated",
		Account: &snap,
	})
	return nil
}

// SaveDraft persists the composer draft text for a chat.
func (m *Manager) SaveDraft(accountID, chatID, draft string) error {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	if err := acc.store.SaveDraft(chatID, draft); err != nil {
		return mapStoreErr(err)
	}
	if details, err := acc.store.GetChat(chatID); err == nil {
		cs := details.ChatSummary
		m.Emit(domain.TransportEvent{
			Type:      "chat.updated",
			AccountID: accountID,
			Chat:      &cs,
		})
	}
	return nil
}

// SendPresence forwards outbound typing/recording/paused state to the account's AccountClient.
// It intentionally does NOT mutate inbound partner presence or emit typing.changed.
func (m *Manager) SendPresence(ctx context.Context, accountID, chatID string, state domain.OutboundPresenceState) error {
	switch state {
	case domain.OutboundPresenceComposing, domain.OutboundPresenceRecording, domain.OutboundPresencePaused:
	default:
		return domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("invalid outbound presence state %q", state), false)
	}
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	if !acc.store.HasChat(chatID) {
		return domain.NewTransportError(domain.ErrCodeNotFound, fmt.Sprintf("chat %q not found", chatID), false)
	}
	if cli := acc.getClient(); cli != nil {
		// Who types is here, whatever the window last said. Typing is only shown of somebody online.
		if state != domain.OutboundPresencePaused && !m.looking.Swap(true) {
			if p := acc.phone(); p != nil {
				p.ShowOnline(ctx)
			}
		}
		if err := cli.SendPresence(ctx, chatID, state); err != nil && err != errOffline && err != errSelfOnly {
			return err // that nobody saw the typing is no news for the window
		}
	}
	return nil
}

// ListMessages returns paginated messages in chronological ASC order.
func (m *Manager) ListMessages(accountID, chatID, beforeCursor, afterCursor string, limit int) ([]domain.MessageRecord, string, string, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, "", "", err
	}
	items, prev, next, err := acc.store.ListMessages(chatID, beforeCursor, afterCursor, limit)
	if err != nil {
		return nil, "", "", mapStoreErr(err)
	}
	if items == nil {
		items = []domain.MessageRecord{}
	}
	return acc.withQuotes(items), prev, next, nil
}

// SendMessage persists an outgoing message, forwards to the live AccountClient when attached,
// and emits message.created + chat.updated.
func (m *Manager) SendMessage(ctx context.Context, input domain.SendMessageInput) (domain.MessageRecord, error) {
	acc, err := m.getAccount(input.AccountID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	if !acc.store.HasChat(input.ChatID) {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeNotFound, fmt.Sprintf("chat %q not found", input.ChatID), false)
	}

	if input.Media != nil && input.Media.Round {
		// A video note goes on as a video like any other: the library can't send one
		plain := *input.Media
		plain.Round = false
		input.Media = &plain
	}
	kind := input.Kind
	if kind == "" {
		switch {
		case input.Poll != nil:
			kind = domain.MessageKindPoll
		case input.VoiceNote != nil:
			kind = domain.MessageKindVoice
		case input.Media != nil:
			kind = domain.MessageKind(input.Media.Kind)
		default:
			kind = domain.MessageKindText
		}
	}

	if kind == domain.MessageKindText && strings.TrimSpace(input.Body) == "" {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "message body cannot be empty", false)
	}
	if kind == domain.MessageKindPoll {
		if input.Poll == nil || strings.TrimSpace(input.Poll.Question) == "" || len(input.Poll.Options) < 2 {
			return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "poll requires a question and at least 2 options", false)
		}
	}

	if phone := acc.phone(); phone != nil {
		return m.sendLive(ctx, acc, phone, kind, input)
	}

	msgID := "msg-" + uuid.NewString()
	createdAt := nowISO()
	if cli := acc.getClient(); cli != nil {
		receipt, err := cli.SendMessage(ctx, input, msgID)
		if err != nil {
			return domain.MessageRecord{}, err
		}
		if receipt.MessageID != "" {
			msgID = receipt.MessageID
		}
		if !receipt.Timestamp.IsZero() {
			createdAt = domain.FormatTimestamp(receipt.Timestamp)
		}
	}

	dirSource := input.Body
	if dirSource == "" && input.Poll != nil {
		dirSource = input.Poll.Question
	}
	if dirSource == "" && input.Media != nil {
		dirSource = input.Media.Caption
	}

	accSnap := acc.snapshot()
	msg := domain.MessageRecord{
		ID:               msgID,
		ChatID:           input.ChatID,
		AccountID:        input.AccountID,
		SenderID:         "me",
		SenderName:       accSnap.DisplayName,
		SenderColor:      accSnap.AccentColor,
		FromMe:           true,
		Kind:             kind,
		Body:             input.Body,
		Dir:              domain.TextDirection(text.DetectDirection(dirSource)),
		Status:           domain.MessageStatusSent,
		ReplyToMessageID: input.ReplyToMessageID,
		Reactions:        []domain.Reaction{},
		Media:            input.Media,
		VoiceNote:        input.VoiceNote,
		CreatedAt:        createdAt,
	}

	if msg.Media != nil && msg.Media.MediaID == "" {
		msg.Media.MediaID = "med-" + uuid.NewString()
	}
	if msg.VoiceNote != nil && msg.VoiceNote.MediaID == "" {
		msg.VoiceNote.MediaID = "vn-" + uuid.NewString()
	}
	if input.Poll != nil {
		opts := make([]domain.PollOption, 0, len(input.Poll.Options))
		for i, label := range input.Poll.Options {
			opts = append(opts, domain.PollOption{
				ID:        fmt.Sprintf("opt-%d", i+1),
				Label:     label,
				VoterIDs:  []string{},
				VotedByMe: false,
			})
		}
		msg.Poll = &domain.PollData{
			Question:    input.Poll.Question,
			MultiSelect: input.Poll.MultiSelect,
			Options:     opts,
			TotalVotes:  0,
		}
	}

	if err := acc.store.UpsertMessage(msg); err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	stored, err := acc.store.GetMessage(msgID)
	if err != nil {
		stored = msg
	}

	m.Emit(domain.TransportEvent{
		Type:         "message.created",
		AccountID:    input.AccountID,
		ChatID:       input.ChatID,
		ClientTempID: input.ClientTempID,
		Message:      &stored,
	})
	if details, err := acc.store.GetChat(input.ChatID); err == nil {
		cs := details.ChatSummary
		m.Emit(domain.TransportEvent{
			Type:      "chat.updated",
			AccountID: input.AccountID,
			Chat:      &cs,
		})
	}
	return stored, nil
}

// editWindow is a little more than the 15 minutes the window offers it for.
const editWindow = 16 * time.Minute

// EditMessage updates a message body locally and forwards the edit to AccountClient if attached.
func (m *Manager) EditMessage(ctx context.Context, accountID, chatID, messageID, newText string, mentions []domain.Mention) (domain.MessageRecord, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	trimmed := strings.TrimSpace(newText)
	if trimmed == "" {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "edited text cannot be empty", false)
	}
	editedAt := ""
	if cli := acc.getClient(); cli != nil {
		msg, err := acc.store.GetMessage(messageID)
		if err != nil {
			return domain.MessageRecord{}, mapStoreErr(err)
		}
		if msg.ViewOnce != "" {
			return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "this can't be changed", false)
		}
		// WhatsApp takes a later one and shows it to nobody
		if at, err := time.Parse(time.RFC3339, msg.CreatedAt); err == nil && time.Since(at) > editWindow {
			return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "WhatsApp only takes changes in the first 15 minutes", false)
		}
		var at time.Time
		if phone := acc.phone(); phone != nil && msg.Media != nil {
			at, err = phone.EditCaption(ctx, chatID, messageID, acc.store.Raw(messageID), trimmed, mentions)
		} else {
			at, err = cli.EditMessage(ctx, chatID, messageID, trimmed, mentions)
		}
		if err != nil {
			return domain.MessageRecord{}, err
		}
		if !at.IsZero() {
			editedAt = domain.FormatTimestamp(at)
		}
	}
	updated, err := acc.store.EditMessageAt(chatID, messageID, trimmed, editedAt)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	if err := acc.store.SetMentions(messageID, mentions); err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	updated.Mentions = mentions
	m.Emit(domain.TransportEvent{
		Type:      "message.updated",
		AccountID: accountID,
		ChatID:    chatID,
		Message:   &updated,
	})
	if details, err := acc.store.GetChat(chatID); err == nil {
		cs := details.ChatSummary
		m.Emit(domain.TransportEvent{
			Type:      "chat.updated",
			AccountID: accountID,
			Chat:      &cs,
		})
	}
	return updated, nil
}

// DeleteMessage tombstones a message locally and revokes remotely when scope=="everyone" and a client is attached.
func (m *Manager) DeleteMessage(ctx context.Context, accountID, chatID, messageID, scope string) (domain.MessageRecord, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	if scope == "" {
		scope = "everyone"
	}
	if scope != "me" && scope != "everyone" {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("invalid delete scope %q", scope), false)
	}
	unsent := m.stopSending(ctx, accountID, messageID)
	if scope == "everyone" && !unsent {
		if cli := acc.getClient(); cli != nil {
			// Its sharp copy is a message of its own for WhatsApp, and goes too
			ids := []string{}
			if was, err := acc.store.GetMessage(messageID); err == nil && was.Media != nil {
				if _, sharp, ok := strings.Cut(was.Media.FullURL, "&copy="); ok {
					ids = append(ids, sharp)
				}
			}
			waiting, _ := acc.store.Copies(messageID)
			for _, one := range waiting {
				ids = append(ids, one.ID)
			}
			for _, id := range append(ids, messageID) {
				if err := cli.DeleteMessage(ctx, chatID, id); err != nil {
					return domain.MessageRecord{}, err
				}
			}
		}
	}
	updated, err := acc.store.DeleteMessage(chatID, messageID, scope)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	m.dropFiles(acc)
	m.Emit(domain.TransportEvent{
		Type:      "message.deleted",
		AccountID: accountID,
		ChatID:    chatID,
		MessageID: messageID,
		Scope:     scope,
		Message:   &updated,
	})
	if details, err := acc.store.GetChat(chatID); err == nil {
		cs := details.ChatSummary
		m.Emit(domain.TransportEvent{
			Type:      "chat.updated",
			AccountID: accountID,
			Chat:      &cs,
		})
	}
	return updated, nil
}

// ToggleReaction toggles the local user's emoji reaction on a message and forwards to AccountClient if attached.
// It validates the target message and sends remotely before mutating SQLite so failed remote sends never desync state.
func (m *Manager) ToggleReaction(ctx context.Context, accountID, chatID, messageID, emoji string) (domain.MessageRecord, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	if strings.TrimSpace(emoji) == "" {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeValidation, "emoji cannot be empty", false)
	}
	target, err := acc.store.GetMessage(messageID)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	if target.ChatID != chatID || target.Deleted {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeNotFound, fmt.Sprintf("message %q not found in chat %q", messageID, chatID), false)
	}
	if cli := acc.getClient(); cli != nil {
		sendEmoji := emoji
		for _, r := range target.Reactions {
			if r.FromMe && r.Emoji == emoji {
				sendEmoji = ""
				break
			}
		}
		if err := cli.SendReaction(ctx, chatID, target.Sender(), target.FromMe, messageID, sendEmoji); err != nil {
			return domain.MessageRecord{}, err
		}
	}
	accSnap := acc.snapshot()
	updated, err := acc.store.ToggleReaction(chatID, messageID, "me", accSnap.DisplayName, true, emoji)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	m.reacted(acc, accountID, &updated)
	return updated, nil
}

// reacted tells the chat and the chat list.
func (m *Manager) reacted(acc *managedAccount, accountID string, msg *domain.MessageRecord) {
	m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: accountID, ChatID: msg.ChatID, Message: msg})
	if details, err := acc.store.GetChat(msg.ChatID); err == nil {
		m.Emit(domain.TransportEvent{Type: "chat.updated", AccountID: accountID, Chat: &details.ChatSummary})
	}
}

// StarMessage sets or clears the starred flag on a message.
func (m *Manager) StarMessage(accountID, chatID, messageID string, starred bool) (domain.MessageRecord, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	if phone := acc.phone(); phone != nil {
		msg, err := acc.store.GetMessage(messageID)
		if err != nil {
			return domain.MessageRecord{}, mapStoreErr(err)
		}
		if err := phone.Star(context.Background(), chatID, msg.Sender(), msg.FromMe, messageID, starred); err != nil {
			return domain.MessageRecord{}, err
		}
	}
	updated, err := acc.store.StarMessage(chatID, messageID, starred)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	m.Emit(domain.TransportEvent{
		Type:      "message.updated",
		AccountID: accountID,
		ChatID:    chatID,
		Message:   &updated,
	})
	return updated, nil
}

// VotePoll toggles the local user's vote on a poll option and forwards the updated selection to AccountClient.
// It validates the target poll and sends remotely before mutating SQLite so failed remote sends never desync state.
func (m *Manager) VotePoll(ctx context.Context, accountID, chatID, messageID, optionID string) (domain.MessageRecord, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	acc.votes.Lock()
	defer acc.votes.Unlock()
	target, err := acc.store.GetMessage(messageID)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	if target.ChatID != chatID || target.Deleted || target.Poll == nil {
		return domain.MessageRecord{}, domain.NewTransportError(domain.ErrCodeNotFound, fmt.Sprintf("poll message %q not found in chat %q", messageID, chatID), false)
	}
	selected, err := computeNextPollSelection(target.Poll, "me", optionID)
	if err != nil {
		return domain.MessageRecord{}, err
	}
	if cli := acc.getClient(); cli != nil {
		if err := cli.VotePoll(ctx, chatID, target.Sender(), target.FromMe, messageID, selected); err != nil {
			return domain.MessageRecord{}, err
		}
	}
	updated, err := acc.store.VotePoll(chatID, messageID, "me", optionID)
	if err != nil {
		return domain.MessageRecord{}, mapStoreErr(err)
	}
	m.Emit(domain.TransportEvent{
		Type:      "message.updated",
		AccountID: accountID,
		ChatID:    chatID,
		Message:   &updated,
	})
	return updated, nil
}

func computeNextPollSelection(poll *domain.PollData, voterID, optionID string) ([]string, error) {
	targetIdx := -1
	voted := make([]bool, len(poll.Options))
	for i, opt := range poll.Options {
		if opt.ID == optionID {
			targetIdx = i
		}
		for _, v := range opt.VoterIDs {
			if v == voterID {
				voted[i] = true
				break
			}
		}
	}
	if targetIdx < 0 {
		return nil, domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("poll option not found: %s", optionID), false)
	}
	if poll.MultiSelect {
		voted[targetIdx] = !voted[targetIdx]
	} else {
		wasVoted := voted[targetIdx]
		for i := range voted {
			voted[i] = false
		}
		if !wasVoted {
			voted[targetIdx] = true
		}
	}
	selected := make([]string, 0, len(poll.Options))
	for i, opt := range poll.Options {
		if voted[i] {
			selected = append(selected, opt.Label)
		}
	}
	return selected, nil
}

// SearchMessages executes an FTS5 Arabic+English search inside a single account.
func (m *Manager) SearchMessages(accountID, query, chatID string, kind domain.MessageKind, limit int) ([]domain.SearchHit, float64, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, 0, err
	}
	hits, tookMs, err := acc.store.SearchMessages(query, chatID, kind, limit)
	if err != nil {
		return nil, 0, mapStoreErr(err)
	}
	if hits == nil {
		hits = []domain.SearchHit{}
	}
	return hits, tookMs, nil
}

// ListMedia returns items for a chat's media/documents/links drawer.
func (m *Manager) ListMedia(accountID, chatID, category string) ([]domain.MediaItem, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, err
	}
	items, err := acc.store.ListMedia(chatID, category)
	if err != nil {
		return nil, mapStoreErr(err)
	}
	if items == nil {
		items = []domain.MediaItem{}
	}
	return items, nil
}

// ListBackups returns backup archives for one account or across all accounts.
func (m *Manager) ListBackups(accountID string) ([]domain.BackupInfo, error) {
	if accountID != "" {
		acc, err := m.getAccount(accountID)
		if err != nil {
			return nil, err
		}
		items, err := acc.store.ListBackups()
		if err != nil {
			return nil, mapStoreErr(err)
		}
		if items == nil {
			items = []domain.BackupInfo{}
		}
		return items, nil
	}

	m.mu.RLock()
	accs := make([]*managedAccount, 0, len(m.accountOrder))
	for _, id := range m.accountOrder {
		if acc, ok := m.accounts[id]; ok {
			accs = append(accs, acc)
		}
	}
	m.mu.RUnlock()

	all := make([]domain.BackupInfo, 0)
	for _, acc := range accs {
		items, err := acc.store.ListBackups()
		if err != nil {
			return nil, mapStoreErr(err)
		}
		all = append(all, items...)
	}
	return all, nil
}

// CreateBackup runs an atomic VACUUM INTO backup archive for accountID and emits progress events.
func (m *Manager) CreateBackup(accountID string, encrypted, includesMedia bool, passphrase string) (domain.BackupInfo, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.BackupInfo{}, err
	}
	if encrypted && passphrase == "" {
		return domain.BackupInfo{}, domain.NewTransportError(domain.ErrCodeValidation, "passphrase is required for encrypted backups", false)
	}

	jobID := "job-" + uuid.NewString()
	snap := acc.snapshot()
	info, err := backup.Create(acc.store, backup.Options{
		AccountName:   snap.Label,
		Encrypted:     encrypted,
		IncludesMedia: includesMedia,
		Passphrase:    passphrase,
		MediaCache:    acc.media,
		OnProgress: func(phase domain.BackupPhase, progress int) {
			p := progress
			m.Emit(domain.TransportEvent{
				Type:      "backup.progress",
				AccountID: accountID,
				JobID:     jobID,
				Phase:     string(phase),
				Progress:  &p,
			})
		},
	})
	if err != nil {
		p := 0
		m.Emit(domain.TransportEvent{
			Type:      "backup.progress",
			AccountID: accountID,
			JobID:     jobID,
			Phase:     string(domain.BackupPhaseError),
			Progress:  &p,
			Error:     err.Error(),
		})
		if errors.Is(err, backup.ErrPassphraseRequired) {
			return domain.BackupInfo{}, domain.NewTransportError(domain.ErrCodeValidation, err.Error(), false)
		}
		return domain.BackupInfo{}, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}

	m.Emit(domain.TransportEvent{
		Type:      "backup.completed",
		AccountID: accountID,
		JobID:     jobID,
		Backup:    &info,
	})
	return info, nil
}

// ExportChat exports a single chat to portable JSON or standalone HTML.
func (m *Manager) ExportChat(accountID, chatID, format string, includeMedia bool) (domain.ExportResult, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.ExportResult{}, err
	}
	res, err := backup.ExportChat(acc.store, chatID, format, "", includeMedia)
	if err != nil {
		return domain.ExportResult{}, mapStoreErr(err)
	}
	return res, nil
}

// --- Lifecycle & WAL Checkpointing ---

// CheckpointAll flushes SQLite WAL files for every managed account store and whatsmeow DB.
func (m *Manager) CheckpointAll() error {
	m.mu.RLock()
	accs := make([]*managedAccount, 0, len(m.accountOrder))
	for _, id := range m.accountOrder {
		if acc, ok := m.accounts[id]; ok {
			accs = append(accs, acc)
		}
	}
	m.mu.RUnlock()

	var firstErr error
	for _, acc := range accs {
		if err := acc.store.CheckpointWAL(); err != nil && firstErr == nil {
			firstErr = err
		}
		if cli := acc.getClient(); cli != nil {
			if cp, ok := cli.(WALCheckpointer); ok {
				if err := cp.Checkpoint(); err != nil && firstErr == nil {
					firstErr = err
				}
			}
		}
	}
	return firstErr
}

// Close cleanly disconnects all clients, checkpoints SQLite WALs, and closes all databases.
func (m *Manager) Close() error {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil
	}
	m.closed = true
	close(m.over)
	m.stopLinkLocked()
	accs := make([]*managedAccount, 0, len(m.accounts))
	for _, acc := range m.accounts {
		accs = append(accs, acc)
	}
	m.mu.Unlock()

	var firstErr error
	for _, acc := range accs {
		if err := closeManagedAccount(acc); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func closeManagedAccount(acc *managedAccount) error {
	var firstErr error
	if cli := acc.getClient(); cli != nil {
		_ = cli.Disconnect()
		if cp, ok := cli.(WALCheckpointer); ok {
			if err := cp.Checkpoint(); err != nil && firstErr == nil {
				firstErr = err
			}
		}
		if err := cli.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	acc.mu.Lock()
	acc.closing = true
	acc.mu.Unlock()
	acc.work.Wait()
	if acc.store != nil {
		if err := acc.store.CheckpointWAL(); err != nil && firstErr == nil {
			firstErr = err
		}
		if err := acc.store.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// --- Internal helpers ---

func (m *Manager) getAccount(accountID string) (*managedAccount, error) {
	if strings.TrimSpace(accountID) == "" {
		return nil, domain.NewTransportError(domain.ErrCodeValidation, "accountId is required", false)
	}
	m.mu.RLock()
	acc, ok := m.accounts[accountID]
	m.mu.RUnlock()
	if !ok {
		return nil, domain.NewTransportError(domain.ErrCodeNotFound, fmt.Sprintf("account %q not found", accountID), false)
	}
	return acc, nil
}

func (m *Manager) openManagedAccountLocked(cfg AccountConfig) (*managedAccount, error) {
	st, err := store.Open(m.dataDir, cfg.ID)
	if err != nil {
		return nil, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	mc, err := media.Open(m.dataDir, cfg.ID)
	if err != nil {
		_ = st.Close()
		return nil, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	_ = st.FailUnsent()
	_ = st.Mend()
	// Kept as "+0" before
	own := map[string]string{}
	for jid, name := range fixedNames {
		own[jid.String()] = name
	}
	_ = st.Rename(own)
	self := cfg.DisplayName
	if self == cfg.PhoneNumber {
		self = ""
	}
	_, _ = st.NameSelf(self, cfg.AvatarURL)
	return &managedAccount{
		summary: domain.AccountSummary{
			ID:              cfg.ID,
			Label:           cfg.Label,
			DisplayName:     cfg.DisplayName,
			PhoneNumber:     cfg.PhoneNumber,
			AccentColor:     cfg.AccentColor,
			AvatarColor:     cfg.AvatarColor,
			AvatarURL:       cfg.AvatarURL,
			ConnectionState: cfg.ConnectionState,
			LastSyncedAt:    cfg.LastSyncedAt,
		},
		store: st,
		media: mc,
		dir:   st.AccountDir(),
	}, nil
}

func (m *Manager) loadRegistry() error {
	path := filepath.Join(m.dataDir, registryFileName)
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("wa: read registry: %w", err)
	}
	var reg accountRegistry
	if err := json.Unmarshal(raw, &reg); err != nil {
		return fmt.Errorf("wa: decode registry: %w", err)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, cfg := range reg.Accounts {
		if !safeAccountIDRegex.MatchString(cfg.ID) || strings.Contains(cfg.ID, "..") {
			continue
		}
		acc, err := m.openManagedAccountLocked(cfg)
		if err != nil {
			return err
		}
		m.accounts[cfg.ID] = acc
		m.accountOrder = append(m.accountOrder, cfg.ID)
	}
	return nil
}

func (m *Manager) saveRegistryLocked() error {
	reg := accountRegistry{
		Accounts: make([]AccountConfig, 0, len(m.accountOrder)),
	}
	for _, id := range m.accountOrder {
		acc, ok := m.accounts[id]
		if !ok {
			continue
		}
		acc.mu.RLock()
		s := acc.summary
		acc.mu.RUnlock()
		reg.Accounts = append(reg.Accounts, AccountConfig{
			ID:              s.ID,
			Label:           s.Label,
			DisplayName:     s.DisplayName,
			PhoneNumber:     s.PhoneNumber,
			AccentColor:     s.AccentColor,
			AvatarColor:     s.AvatarColor,
			AvatarURL:       s.AvatarURL,
			ConnectionState: s.ConnectionState,
			LastSyncedAt:    s.LastSyncedAt,
		})
	}
	data, err := json.MarshalIndent(reg, "", "  ")
	if err != nil {
		return err
	}
	dest := filepath.Join(m.dataDir, registryFileName)
	tmp, err := os.CreateTemp(m.dataDir, ".accounts-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, dest); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

func mapStoreErr(err error) error {
	if err == nil {
		return nil
	}
	var te *domain.TransportError
	if errors.As(err, &te) {
		return te
	}
	switch {
	case errors.Is(err, store.ErrNotFound):
		return domain.NewTransportError(domain.ErrCodeNotFound, err.Error(), false)
	case errors.Is(err, store.ErrValidation), errors.Is(err, store.ErrInvalidAccountID):
		return domain.NewTransportError(domain.ErrCodeValidation, err.Error(), false)
	default:
		return domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
}

func nowISO() string {
	return domain.NowISO()
}
