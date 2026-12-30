package wa

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCompanionReg"
	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/sqlite"
)

// ClientOptions says what a client may do.
type ClientOptions struct {
	// SelfOnly is for trying a build with a real number: whatever others could see is
	// refused, except in the chat with oneself.
	SelfOnly bool
	// Quiet: others don't see that messages were read.
	Quiet func() bool
	// Hidden: others don't see that somebody is online or typing. WhatsApp then doesn't tell about them either.
	Hidden func() bool
	// Looking: somebody is in front of the window. The phone stays silent while a linked device is online.
	Looking func() bool
}

// WhatsmeowAdapter is one linked phone. Its keys are in <accountDir>/whatsmeow.db.
type WhatsmeowAdapter struct {
	channelPictures sync.Map // id -> where its small picture is
	usernames       usernames
	watched         atomic.Value // the chat that is open, as text
	accountID       string
	db              *sql.DB
	container       *sqlstore.Container
	cli             *whatsmeow.Client
	callbacks       ClientCallbacks
	options         ClientOptions

	connected   atomic.Bool
	lastRefresh atomic.Int64
	// Groups in which members are known by their hidden address
	hidden  sync.Map
	retries sync.Map // message ID -> chan *events.MediaRetry
	mutes   sync.Map // chat ID -> the newest *events.Mute
	places  sync.Map // "pin" or "archive", chat ID -> the newest placeWord
	lost    lostStickers
	waiting waiting
	held    heldBack
	dir     string
	mended  sync.Map // parts of the phone's settings asked for again since the start

	mu     sync.Mutex
	closed bool
}

// NewWhatsmeowClientFactory returns a ClientFactory backed by WhatsmeowAdapter.
func NewWhatsmeowClientFactory(options ClientOptions) ClientFactory {
	return func(ctx context.Context, accountID, accountDir string, callbacks ClientCallbacks) (AccountClient, error) {
		return NewWhatsmeowAdapter(ctx, accountID, accountDir, callbacks, options)
	}
}

var deviceOnce sync.Once

// NewWhatsmeowAdapter opens the keys of an account and listens to WhatsApp for it.
func NewWhatsmeowAdapter(ctx context.Context, accountID, accountDir string, callbacks ClientCallbacks, options ClientOptions) (*WhatsmeowAdapter, error) {
	if err := os.MkdirAll(accountDir, 0o700); err != nil {
		return nil, fmt.Errorf("whatsmeow: mkdir %s: %w", accountDir, err)
	}
	deviceOnce.Do(func() {
		// As it is called on the phone, under Linked devices
		wastore.SetOSInfo("Lanner", [3]uint32{1, 0, 0})
		wastore.DeviceProps.PlatformType = waCompanionReg.DeviceProps_DESKTOP.Enum()
	})
	if options.Quiet == nil {
		options.Quiet = func() bool { return true }
	}
	if options.Hidden == nil {
		options.Hidden = options.Quiet
	}
	if options.Looking == nil {
		options.Looking = func() bool { return true }
	}
	db, err := sqlite.Open(filepath.Join(accountDir, "whatsmeow.db"))
	if err != nil {
		return nil, fmt.Errorf("whatsmeow: open sqlite: %w", err)
	}
	// Nothing is logged: the library's messages name people
	container := sqlstore.NewWithDB(db, "sqlite3", waLog.Noop)
	if err := container.Upgrade(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("whatsmeow: upgrade sqlstore: %w", err)
	}
	device, err := container.GetFirstDevice(ctx)
	if err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("whatsmeow: get first device: %w", err)
	}
	a := &WhatsmeowAdapter{accountID: accountID, db: db, container: container, callbacks: callbacks, options: options, dir: accountDir}
	a.usernames.load(filepath.Join(accountDir, "usernames.json"))
	a.cli = whatsmeow.NewClient(device, waLog.Noop)
	a.cli.SetMediaHTTPClient(&http.Client{Transport: counting{http.DefaultTransport.(*http.Transport).Clone()}})
	a.cli.InitialAutoReconnect = true
	// Only what is stored is confirmed. What comes again was read once already, so its text has to be kept until then.
	a.cli.EnableDecryptedEventBuffer = true
	a.noteMisses()
	a.cli.AddEventHandlerWithSuccessStatus(a.handleEvent)
	return a, nil
}

// RefreshVersion asks WhatsApp which version its own web client has. With an old one the
// server refuses the connection.
func RefreshVersion(ctx context.Context) error {
	ctx, stop := context.WithTimeout(ctx, 8*time.Second)
	defer stop()
	v, err := whatsmeow.GetLatestVersion(ctx, &http.Client{})
	if err != nil {
		return err
	}
	if wastore.GetWAVersion().LessThan(*v) {
		wastore.SetWAVersion(*v)
	}
	return nil
}

// KeptVersion takes over WhatsApp's version from the last start, so that nobody waits for that question.
// It gives back whether there was one, and what keeps the version of now.
func KeptVersion(dir string) (known bool, keep func()) {
	path := filepath.Join(dir, "whatsapp-version")
	if raw, err := os.ReadFile(path); err == nil {
		if v, err := wastore.ParseVersion(strings.TrimSpace(string(raw))); err == nil {
			known = true
			if wastore.GetWAVersion().LessThan(v) {
				wastore.SetWAVersion(v)
			}
		}
	}
	return known, func() { _ = os.WriteFile(path, []byte(wastore.GetWAVersion().String()), 0o600) }
}

func (a *WhatsmeowAdapter) say(state domain.ConnectionState, reason string) {
	if a.callbacks.OnConnection != nil {
		a.callbacks.OnConnection(state, reason)
	}
}

// IsLoggedIn reports whether a phone is linked.
func (a *WhatsmeowAdapter) IsLoggedIn() bool { return a.cli.Store != nil && a.cli.Store.ID != nil }

// IsConnected reports whether WhatsApp can be reached now.
func (a *WhatsmeowAdapter) IsConnected() bool { return a.connected.Load() && a.cli.IsConnected() }

// Connect connects a phone that is linked already.
func (a *WhatsmeowAdapter) Connect(context.Context) error {
	if !a.IsLoggedIn() {
		a.say(domain.ConnectionStateQRRequired, "")
		return domain.NewTransportError(domain.ErrCodeUnauthorized, "this phone is not linked", false)
	}
	a.say(domain.ConnectionStateConnecting, "")
	if err := a.cli.Connect(); err != nil {
		return domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp can't be reached", true)
	}
	return nil
}

// Disconnect closes the connection.
func (a *WhatsmeowAdapter) Disconnect() error {
	a.connected.Store(false)
	a.cli.Disconnect()
	a.say(domain.ConnectionStateDisconnected, "")
	return nil
}

// OnlyFor makes linking work for one number alone.
func (a *WhatsmeowAdapter) OnlyFor(allowed func(phone string) bool) {
	a.cli.PrePairCallback = func(jid types.JID, _, _ string) bool { return allowed("+" + jid.User) }
}

// Me is the linked phone's number and the name its owner gave himself.
func (a *WhatsmeowAdapter) Me() (phone, name string) {
	if !a.IsLoggedIn() {
		return "", ""
	}
	return "+" + a.cli.Store.ID.User, a.cli.Store.PushName
}

// PairQR starts linking and passes on what is to be shown as a square code, until ctx ends.
func (a *WhatsmeowAdapter) PairQR(ctx context.Context) (<-chan QRCodeEvent, error) {
	if a.IsLoggedIn() {
		return nil, domain.NewTransportError(domain.ErrCodeConflict, "a phone is linked already", false)
	}
	codes, err := a.cli.GetQRChannel(ctx)
	if err != nil {
		return nil, domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("linking didn't start: %v", err), true)
	}
	if err := a.cli.Connect(); err != nil {
		return nil, domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp can't be reached", true)
	}
	out := make(chan QRCodeEvent, 8)
	go func() {
		defer close(out)
		for evt := range codes {
			e := QRCodeEvent{Event: evt.Event, Code: evt.Code}
			if evt.Error != nil {
				e.Error = evt.Error.Error()
			}
			out <- e
		}
	}()
	return out, nil
}

// PairPhone gives the code that is typed on the phone instead. PairQR has to be running.
func (a *WhatsmeowAdapter) PairPhone(ctx context.Context, phone string) (string, error) {
	digits := onlyDigits(phone)
	if len(digits) < 7 || strings.HasPrefix(digits, "0") {
		return "", domain.NewTransportError(domain.ErrCodeValidation, "write the number with its country code", false)
	}
	code, err := a.cli.PairPhone(ctx, digits, true, whatsmeow.PairClientChrome, "Chrome (Windows)")
	if err != nil {
		return "", domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("no code: %v", err), true)
	}
	return code, nil
}

// Unlink takes this computer off the phone's list of linked devices.
func (a *WhatsmeowAdapter) Unlink(ctx context.Context) error { return a.cli.Logout(ctx) }

// Checkpoint writes everything into whatsmeow.db itself.
func (a *WhatsmeowAdapter) Checkpoint() error {
	var busy, frames, done int
	if err := a.db.QueryRow("PRAGMA wal_checkpoint(TRUNCATE);").Scan(&busy, &frames, &done); err != nil {
		return fmt.Errorf("whatsmeow: checkpoint: %w", err)
	}
	if busy != 0 {
		return errors.New("whatsmeow: checkpoint: database busy")
	}
	return nil
}

// Close ends the connection and closes the keys.
func (a *WhatsmeowAdapter) Close() error {
	a.mu.Lock()
	if a.closed {
		a.mu.Unlock()
		return nil
	}
	a.closed = true
	a.mu.Unlock()
	a.connected.Store(false)
	a.cli.Disconnect()
	bad := a.Checkpoint()
	if err := a.db.Close(); err != nil && bad == nil {
		bad = err
	}
	return bad
}

// handleConnection deals with everything about the connection itself.
func (a *WhatsmeowAdapter) handleConnection(raw any) {
	switch evt := raw.(type) {
	case *events.PairSuccess:
		a.noteMisses()
		if a.callbacks.OnPaired != nil {
			a.callbacks.OnPaired("+" + evt.ID.User)
		}
	case *events.Connected:
		a.connected.Store(true)
		if a.held.connected(a.cli.LastSuccessfulConnect) {
			a.sayHeld(false) // what is still too much for the disk says so again
		}
		a.say(domain.ConnectionStateConnected, "")
		a.sayMe()
		a.ShowOnline(context.Background())
		go a.loadGroups(context.Background())
	case *events.Disconnected:
		a.connected.Store(false)
		// Only being linked: nobody tries again by itself, so the way to link it has to stay
		if !a.IsLoggedIn() {
			a.say(domain.ConnectionStateQRRequired, "")
			return
		}
		a.say(domain.ConnectionStateReconnecting, "")
	case *events.LoggedOut:
		a.connected.Store(false)
		a.say(domain.ConnectionStateQRRequired, "unlinked")
	case *events.StreamReplaced:
		a.connected.Store(false)
		a.say(domain.ConnectionStateDisconnected, "replaced")
	case *events.TemporaryBan:
		a.connected.Store(false)
		a.say(domain.ConnectionStateDisconnected, "banned")
	case *events.ClientOutdated:
		a.connected.Store(false)
		a.say(domain.ConnectionStateDisconnected, "outdated")
		// Once an hour at most: asking again and again helps nobody
		if last := a.lastRefresh.Load(); time.Since(time.Unix(last, 0)) > time.Hour {
			a.lastRefresh.Store(time.Now().Unix())
			go func() {
				if RefreshVersion(context.Background()) == nil {
					_ = a.Connect(context.Background())
				}
			}()
		}
	}
}

// ShowOnline tells WhatsApp whether somebody is here. In quiet mode nobody is.
func (a *WhatsmeowAdapter) ShowOnline(ctx context.Context) {
	if !a.IsConnected() || a.cli.Store.PushName == "" || a.options.SelfOnly {
		return
	}
	if a.options.Hidden() || !a.options.Looking() {
		_ = a.cli.SendPresence(ctx, types.PresenceUnavailable)
		return
	}
	// Only who is online is told about others, and what was asked for before is forgotten
	if a.cli.SendPresence(ctx, types.PresenceAvailable) == nil {
		if id, _ := a.watched.Load().(string); id != "" {
			a.Watch(ctx, id)
		}
	}
}

// sayMe passes on the name its owner gave himself. It comes with the first big load, which isn't told as a change.
func (a *WhatsmeowAdapter) sayMe() {
	if name := a.cli.Store.PushName; name != "" && a.callbacks.OnMe != nil {
		a.callbacks.OnMe(name)
	}
}

func onlyDigits(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, s)
}

func parseNonADJID(raw string) (types.JID, error) {
	jid, err := types.ParseJID(raw)
	if err != nil || jid.User == "" {
		return types.JID{}, domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("no such chat: %q", raw), false)
	}
	return jid.ToNonAD(), nil
}
