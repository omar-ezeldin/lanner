package wa

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCompanionReg"
	"go.mau.fi/whatsmeow/proto/waE2E"
	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/text"
)

var osInfoOnce sync.Once

// WhatsmeowAdapter implements AccountClient using go.mau.fi/whatsmeow with an
// isolated per-account SQLite database at <accountDir>/whatsmeow.db.
type WhatsmeowAdapter struct {
	accountID string
	dir       string
	db        *sql.DB
	container *sqlstore.Container
	cli       *whatsmeow.Client
	callbacks ClientCallbacks
	log       waLog.Logger

	connected atomic.Bool
	mu        sync.Mutex
	closed    bool
}

// NewWhatsmeowClientFactory returns a ClientFactory backed by WhatsmeowAdapter.
func NewWhatsmeowClientFactory() ClientFactory {
	return func(ctx context.Context, accountID, accountDir string, callbacks ClientCallbacks) (AccountClient, error) {
		return NewWhatsmeowAdapter(ctx, accountID, accountDir, callbacks)
	}
}

// NewWhatsmeowAdapter opens <accountDir>/whatsmeow.db in WAL mode and wires whatsmeow event handlers.
func NewWhatsmeowAdapter(ctx context.Context, accountID, accountDir string, callbacks ClientCallbacks) (*WhatsmeowAdapter, error) {
	if err := os.MkdirAll(accountDir, 0o700); err != nil {
		return nil, fmt.Errorf("whatsmeow: mkdir %s: %w", accountDir, err)
	}

	osInfoOnce.Do(func() {
		wastore.SetOSInfo("Linux", [3]uint32{1, 0, 0})
		wastore.DeviceProps.PlatformType = waCompanionReg.DeviceProps_CHROME.Enum()
	})

	dbPath := filepath.Join(accountDir, "whatsmeow.db")
	params := url.Values{}
	params.Set("_foreign_keys", "on")
	params.Set("_busy_timeout", "5000")
	params.Set("_journal_mode", "WAL")
	params.Set("_synchronous", "NORMAL")
	dsn := "file:" + filepath.ToSlash(dbPath) + "?" + params.Encode()

	db, err := sql.Open("sqlite3", dsn)
	if err != nil {
		return nil, fmt.Errorf("whatsmeow: open sqlite: %w", err)
	}
	for _, pragma := range []string{
		"PRAGMA journal_mode = WAL;",
		"PRAGMA synchronous = NORMAL;",
		"PRAGMA foreign_keys = ON;",
		"PRAGMA busy_timeout = 5000;",
	} {
		if _, err := db.ExecContext(ctx, pragma); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("whatsmeow: exec %q: %w", pragma, err)
		}
	}

	waLogger := waLog.Stdout("WA-"+accountID, "WARN", true)
	container := sqlstore.NewWithDB(db, "sqlite3", waLogger)
	if err := container.Upgrade(ctx); err != nil {
		_ = container.Close()
		_ = db.Close()
		return nil, fmt.Errorf("whatsmeow: upgrade sqlstore: %w", err)
	}

	device, err := container.GetFirstDevice(ctx)
	if err != nil {
		_ = container.Close()
		_ = db.Close()
		return nil, fmt.Errorf("whatsmeow: get first device: %w", err)
	}

	cli := whatsmeow.NewClient(device, waLogger)
	adapter := &WhatsmeowAdapter{
		accountID: accountID,
		dir:       accountDir,
		db:        db,
		container: container,
		cli:       cli,
		callbacks: callbacks,
		log:       waLogger,
	}
	cli.AddEventHandler(adapter.handleEvent)
	return adapter, nil
}

// IsLoggedIn reports whether this device already has a paired WhatsApp session.
func (a *WhatsmeowAdapter) IsLoggedIn() bool {
	return a.cli != nil && a.cli.Store != nil && a.cli.Store.ID != nil
}

// IsConnected reports whether the WhatsApp WebSocket session is active.
func (a *WhatsmeowAdapter) IsConnected() bool {
	return a.connected.Load() && a.cli != nil && a.cli.IsConnected()
}

// OwnerJID returns the non-AD JID for the linked device, if logged in.
func (a *WhatsmeowAdapter) OwnerJID() string {
	if !a.IsLoggedIn() {
		return ""
	}
	return a.cli.Store.ID.ToNonAD().String()
}

// Connect connects an already-linked WhatsApp session.
func (a *WhatsmeowAdapter) Connect(ctx context.Context) error {
	if !a.IsLoggedIn() {
		if a.callbacks.OnConnection != nil {
			a.callbacks.OnConnection(domain.ConnectionStateQRRequired, "device not linked")
		}
		return domain.NewTransportError(domain.ErrCodeUnauthorized, "account is not linked; pair via QR or phone code first", false)
	}
	if a.callbacks.OnConnection != nil {
		a.callbacks.OnConnection(domain.ConnectionStateConnecting, "")
	}
	if err := a.cli.Connect(); err != nil {
		return domain.NewTransportError(domain.ErrCodeDisconnected, fmt.Sprintf("whatsmeow connect: %v", err), true)
	}
	return nil
}

// Disconnect closes the live WhatsApp WebSocket connection.
func (a *WhatsmeowAdapter) Disconnect() error {
	a.connected.Store(false)
	if a.cli != nil {
		a.cli.Disconnect()
	}
	if a.callbacks.OnConnection != nil {
		a.callbacks.OnConnection(domain.ConnectionStateDisconnected, "disconnected")
	}
	return nil
}

// PairQR initiates QR-code linking and streams QRCodeEvents until success, timeout, or cancellation.
func (a *WhatsmeowAdapter) PairQR(ctx context.Context) (<-chan QRCodeEvent, error) {
	if a.IsLoggedIn() {
		ch := make(chan QRCodeEvent, 1)
		ch <- QRCodeEvent{Event: "success"}
		close(ch)
		return ch, nil
	}

	qrChan, err := a.cli.GetQRChannel(ctx)
	if err != nil {
		return nil, domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("get QR channel: %v", err), true)
	}
	if a.callbacks.OnConnection != nil {
		a.callbacks.OnConnection(domain.ConnectionStateQRRequired, "waiting for QR scan")
	}
	if err := a.cli.Connect(); err != nil {
		return nil, domain.NewTransportError(domain.ErrCodeDisconnected, fmt.Sprintf("whatsmeow connect: %v", err), true)
	}

	out := make(chan QRCodeEvent, 8)
	go func() {
		defer close(out)
		for evt := range qrChan {
			switch evt.Event {
			case "code":
				out <- QRCodeEvent{Event: "code", Code: evt.Code}
			case "success":
				out <- QRCodeEvent{Event: "success"}
				return
			default:
				errMsg := ""
				if evt.Error != nil {
					errMsg = evt.Error.Error()
				}
				out <- QRCodeEvent{Event: evt.Event, Error: errMsg}
				return
			}
		}
	}()
	return out, nil
}

// PairPhone links the device using an 8-character WhatsApp phone pairing code.
func (a *WhatsmeowAdapter) PairPhone(ctx context.Context, phone string) (string, error) {
	if a.IsLoggedIn() {
		return "", domain.NewTransportError(domain.ErrCodeConflict, "account is already linked", false)
	}
	digits := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, phone)
	if len(digits) < 7 {
		return "", domain.NewTransportError(domain.ErrCodeValidation, "invalid phone number (expected digits with country code)", false)
	}

	qrChan, err := a.cli.GetQRChannel(ctx)
	if err != nil {
		return "", domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("get QR channel: %v", err), true)
	}
	if err := a.cli.Connect(); err != nil {
		return "", domain.NewTransportError(domain.ErrCodeDisconnected, fmt.Sprintf("whatsmeow connect: %v", err), true)
	}

	// Wait for the first QR event so the WhatsApp noise/websocket handshake is ready.
	select {
	case _, ok := <-qrChan:
		if !ok {
			return "", domain.NewTransportError(domain.ErrCodeDisconnected, "pairing channel closed before handshake completed", true)
		}
	case <-ctx.Done():
		return "", domain.NewTransportError(domain.ErrCodeTimeout, ctx.Err().Error(), true)
	}

	code, err := a.cli.PairPhone(ctx, digits, true, whatsmeow.PairClientChrome, "Chrome (Linux)")
	if err != nil {
		return "", domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("pair phone: %v", err), true)
	}
	return code, nil
}

// SendMessage sends an outgoing text, reply, or poll message over WhatsApp.
func (a *WhatsmeowAdapter) SendMessage(ctx context.Context, input domain.SendMessageInput, msgID string) (SendReceipt, error) {
	if !a.IsConnected() {
		return SendReceipt{}, domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp client is not connected", true)
	}
	chatJID, err := parseNonADJID(input.ChatID)
	if err != nil {
		return SendReceipt{}, err
	}

	id := msgID
	if id == "" || strings.HasPrefix(id, "msg-") {
		id = a.cli.GenerateMessageID()
	}

	var waMsg *waE2E.Message
	switch {
	case input.Poll != nil:
		selectable := 1
		if input.Poll.MultiSelect {
			selectable = 0
		}
		waMsg = a.cli.BuildPollCreation(input.Poll.Question, input.Poll.Options, selectable)
	case input.ReplyToMessageID != "":
		ci := &waE2E.ContextInfo{
			StanzaID: proto.String(input.ReplyToMessageID),
		}
		if chatJID.Server != types.GroupServer {
			ci.Participant = proto.String(chatJID.String())
		}
		waMsg = &waE2E.Message{
			ExtendedTextMessage: &waE2E.ExtendedTextMessage{
				Text:        proto.String(input.Body),
				ContextInfo: ci,
			},
		}
	default:
		waMsg = &waE2E.Message{
			Conversation: proto.String(input.Body),
		}
	}

	resp, err := a.cli.SendMessage(ctx, chatJID, waMsg, whatsmeow.SendRequestExtra{ID: id})
	if err != nil {
		return SendReceipt{}, domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("send message: %v", err), true)
	}
	return SendReceipt{
		MessageID: id,
		Timestamp: resp.Timestamp,
	}, nil
}

// EditMessage sends a WhatsApp message edit protocol payload.
func (a *WhatsmeowAdapter) EditMessage(ctx context.Context, chatJIDStr, msgID, newText string) error {
	if !a.IsConnected() {
		return domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp client is not connected", true)
	}
	chatJID, err := parseNonADJID(chatJIDStr)
	if err != nil {
		return err
	}
	editMsg := a.cli.BuildEdit(chatJID, msgID, &waE2E.Message{
		Conversation: proto.String(newText),
	})
	if _, err := a.cli.SendMessage(ctx, chatJID, editMsg); err != nil {
		return domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("edit message: %v", err), true)
	}
	return nil
}

// DeleteMessage revokes a previously sent message for everyone.
func (a *WhatsmeowAdapter) DeleteMessage(ctx context.Context, chatJIDStr, msgID string) error {
	if !a.IsConnected() {
		return domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp client is not connected", true)
	}
	chatJID, err := parseNonADJID(chatJIDStr)
	if err != nil {
		return err
	}
	senderJID := chatJID
	if a.cli.Store != nil && a.cli.Store.ID != nil {
		senderJID = a.cli.Store.ID.ToNonAD()
	}
	revokeMsg := a.cli.BuildRevoke(chatJID, senderJID, msgID)
	if _, err := a.cli.SendMessage(ctx, chatJID, revokeMsg); err != nil {
		return domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("revoke message: %v", err), true)
	}
	return nil
}

// SendReaction sends or clears an emoji reaction on a target message.
func (a *WhatsmeowAdapter) SendReaction(ctx context.Context, chatJIDStr, senderJIDStr string, fromMe bool, msgID, emoji string) error {
	if !a.IsConnected() {
		return domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp client is not connected", true)
	}
	chatJID, err := parseNonADJID(chatJIDStr)
	if err != nil {
		return err
	}
	senderJID, err := a.resolveTargetSender(chatJID, senderJIDStr, fromMe)
	if err != nil {
		return err
	}
	reactionMsg := a.cli.BuildReaction(chatJID, senderJID, msgID, emoji)
	if _, err := a.cli.SendMessage(ctx, chatJID, reactionMsg); err != nil {
		return domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("send reaction: %v", err), true)
	}
	return nil
}

// VotePoll builds and sends a poll vote message.
func (a *WhatsmeowAdapter) VotePoll(ctx context.Context, chatJIDStr, senderJIDStr string, fromMe bool, msgID string, optionLabels []string) error {
	if !a.IsConnected() {
		return domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp client is not connected", true)
	}
	chatJID, err := parseNonADJID(chatJIDStr)
	if err != nil {
		return err
	}
	senderJID, err := a.resolveTargetSender(chatJID, senderJIDStr, fromMe)
	if err != nil {
		return err
	}
	pollInfo := &types.MessageInfo{
		MessageSource: types.MessageSource{
			Chat:     chatJID,
			Sender:   senderJID,
			IsFromMe: fromMe,
		},
		ID: msgID,
	}
	voteMsg, err := a.cli.BuildPollVote(ctx, pollInfo, optionLabels)
	if err != nil {
		return domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("build poll vote: %v", err), false)
	}
	if _, err := a.cli.SendMessage(ctx, chatJID, voteMsg); err != nil {
		return domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("send poll vote: %v", err), true)
	}
	return nil
}

func (a *WhatsmeowAdapter) resolveTargetSender(chatJID types.JID, senderJIDStr string, fromMe bool) (types.JID, error) {
	if fromMe {
		if a.cli != nil && a.cli.Store != nil && a.cli.Store.ID != nil {
			return a.cli.Store.ID.ToNonAD(), nil
		}
		return types.EmptyJID, nil
	}
	if strings.TrimSpace(senderJIDStr) == "" {
		return chatJID, nil
	}
	return parseNonADJID(senderJIDStr)
}

// SendPresence sends real outbound typing, recording, or paused chat state via whatsmeow.
func (a *WhatsmeowAdapter) SendPresence(ctx context.Context, chatJIDStr string, state domain.OutboundPresenceState) error {
	if !a.IsConnected() {
		return domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp client is not connected", true)
	}
	chatJID, err := parseNonADJID(chatJIDStr)
	if err != nil {
		return err
	}

	var (
		cp    types.ChatPresence
		media types.ChatPresenceMedia
	)
	switch state {
	case domain.OutboundPresenceComposing:
		cp = types.ChatPresenceComposing
		media = types.ChatPresenceMediaText
	case domain.OutboundPresenceRecording:
		cp = types.ChatPresenceComposing
		media = types.ChatPresenceMediaAudio
	case domain.OutboundPresencePaused:
		cp = types.ChatPresencePaused
		media = types.ChatPresenceMediaText
	default:
		return domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("invalid presence state %q", state), false)
	}

	if err := a.cli.SendChatPresence(ctx, chatJID, cp, media); err != nil {
		return domain.NewTransportError(domain.ErrCodeInternal, fmt.Sprintf("send chat presence: %v", err), true)
	}
	return nil
}

// Checkpoint flushes whatsmeow.db WAL frames cleanly to disk.
func (a *WhatsmeowAdapter) Checkpoint() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.db == nil {
		return nil
	}
	var busy, logFrames, checkpointed int
	if err := a.db.QueryRow("PRAGMA wal_checkpoint(TRUNCATE);").Scan(&busy, &logFrames, &checkpointed); err != nil {
		return fmt.Errorf("whatsmeow: wal_checkpoint(TRUNCATE): %w", err)
	}
	if busy != 0 {
		return fmt.Errorf("whatsmeow: wal_checkpoint(TRUNCATE) blocked (busy=%d, log=%d, checkpointed=%d)", busy, logFrames, checkpointed)
	}
	return nil
}

// Close disconnects the client, checkpoints whatsmeow.db WAL, and closes the SQL store.
func (a *WhatsmeowAdapter) Close() error {
	a.mu.Lock()
	if a.closed {
		a.mu.Unlock()
		return nil
	}
	a.closed = true
	a.connected.Store(false)
	a.mu.Unlock()

	if a.cli != nil {
		a.cli.Disconnect()
	}
	var firstErr error
	if a.db != nil {
		var busy, logFrames, checkpointed int
		if err := a.db.QueryRow("PRAGMA wal_checkpoint(TRUNCATE);").Scan(&busy, &logFrames, &checkpointed); err != nil && firstErr == nil {
			firstErr = fmt.Errorf("whatsmeow: wal_checkpoint(TRUNCATE): %w", err)
		} else if busy != 0 && firstErr == nil {
			firstErr = fmt.Errorf("whatsmeow: wal_checkpoint(TRUNCATE) blocked (busy=%d, log=%d, checkpointed=%d)", busy, logFrames, checkpointed)
		}
	}
	if a.container != nil {
		if err := a.container.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	if a.db != nil {
		if err := a.db.Close(); err != nil && firstErr == nil && !errors.Is(err, sql.ErrConnDone) {
			firstErr = err
		}
	}
	return firstErr
}

// --- Inbound whatsmeow event translation ---

func (a *WhatsmeowAdapter) handleEvent(raw any) {
	switch evt := raw.(type) {
	case *events.Connected:
		a.connected.Store(true)
		if a.callbacks.OnConnection != nil {
			a.callbacks.OnConnection(domain.ConnectionStateConnected, "")
		}
	case *events.Disconnected:
		a.connected.Store(false)
		if a.callbacks.OnConnection != nil {
			a.callbacks.OnConnection(domain.ConnectionStateReconnecting, "disconnected")
		}
	case *events.LoggedOut:
		a.connected.Store(false)
		if a.callbacks.OnConnection != nil {
			a.callbacks.OnConnection(domain.ConnectionStateQRRequired, evt.Reason.String())
		}
	case *events.Message:
		a.handleMessage(evt)
	case *events.Receipt:
		a.handleReceipt(evt)
	case *events.ChatPresence:
		a.handleChatPresence(evt)
	case *events.Presence:
		a.handlePresence(evt)
	case *events.HistorySync:
		a.handleHistorySync(evt)
	}
}

func (a *WhatsmeowAdapter) handleMessage(evt *events.Message) {
	if evt == nil || evt.Message == nil {
		return
	}
	if evt.Info.Chat.Server == types.BroadcastServer || evt.Info.Chat.Server == types.NewsletterServer {
		return
	}

	unwrapped := evt.UnwrapRaw()
	msg := unwrapped.Message
	if msg == nil {
		return
	}

	chatJID := evt.Info.Chat.ToNonAD().String()
	senderJID := evt.Info.Sender.ToNonAD().String()
	senderName := evt.Info.PushName

	// 1. Revoke & Edit protocol messages.
	if pm := msg.GetProtocolMessage(); pm != nil {
		switch pm.GetType() {
		case waE2E.ProtocolMessage_REVOKE:
			if targetID := pm.GetKey().GetID(); targetID != "" && a.callbacks.OnMessageDeleted != nil {
				a.callbacks.OnMessageDeleted(chatJID, targetID, "everyone")
			}
			return
		case waE2E.ProtocolMessage_MESSAGE_EDIT:
			if targetID := pm.GetKey().GetID(); targetID != "" && pm.GetEditedMessage() != nil && a.callbacks.OnMessageEdited != nil {
				newText := extractWALabel(pm.GetEditedMessage())
				if newText != "" {
					editedAt := ""
					if ts := pm.GetTimestampMS(); ts > 0 {
						editedAt = domain.FormatTimestamp(time.UnixMilli(ts))
					}
					a.callbacks.OnMessageEdited(chatJID, targetID, newText, editedAt)
				}
			}
			return
		}
	}

	// 2. Reactions.
	if rm := msg.GetReactionMessage(); rm != nil {
		if targetID := rm.GetKey().GetID(); targetID != "" && a.callbacks.OnReaction != nil {
			a.callbacks.OnReaction(chatJID, targetID, senderJID, senderName, evt.Info.IsFromMe, rm.GetText())
		}
		return
	}

	// 3. Poll vote updates (decrypt and forward best-effort).
	if pum := msg.GetPollUpdateMessage(); pum != nil {
		vote, err := a.cli.DecryptPollVote(context.Background(), evt)
		if err != nil {
			a.log.Warnf("decrypt poll vote failed: %v", err)
			return
		}
		targetID := pum.GetPollCreationMessageKey().GetID()
		if targetID != "" && vote != nil && a.callbacks.OnPollVote != nil {
			voterID := senderJID
			if evt.Info.IsFromMe {
				voterID = "me"
			}
			a.callbacks.OnPollVote(chatJID, targetID, voterID, vote.GetSelectedOptions())
		}
		return
	}

	// 4. Standard messages & poll creations.
	rec, ok := convertWAMessage(a.accountID, chatJID, senderJID, senderName, evt.Info.ID, evt.Info.IsFromMe, evt.Info.Timestamp, msg)
	if !ok {
		return
	}
	if a.callbacks.OnMessage != nil {
		a.callbacks.OnMessage(rec)
	}
}

func (a *WhatsmeowAdapter) handleReceipt(evt *events.Receipt) {
	if evt == nil || len(evt.MessageIDs) == 0 || a.callbacks.OnReceipt == nil {
		return
	}
	var status domain.MessageStatus
	switch evt.Type {
	case types.ReceiptTypeRead, types.ReceiptTypeReadSelf, types.ReceiptTypePlayed, types.ReceiptTypePlayedSelf:
		status = domain.MessageStatusRead
	case types.ReceiptTypeDelivered, types.ReceiptTypeSender:
		status = domain.MessageStatusDelivered
	default:
		return
	}
	ids := make([]string, len(evt.MessageIDs))
	for i, id := range evt.MessageIDs {
		ids[i] = string(id)
	}
	a.callbacks.OnReceipt(evt.Chat.ToNonAD().String(), ids, status)
}

func (a *WhatsmeowAdapter) handleChatPresence(evt *events.ChatPresence) {
	if evt == nil || a.callbacks.OnPresence == nil {
		return
	}
	state := domain.PresenceStateOnline
	if evt.State == types.ChatPresenceComposing {
		if evt.Media == types.ChatPresenceMediaAudio {
			state = domain.PresenceStateRecording
		} else {
			state = domain.PresenceStateTyping
		}
	}
	a.callbacks.OnPresence(evt.Chat.ToNonAD().String(), evt.Sender.ToNonAD().String(), "", state, "")
}

func (a *WhatsmeowAdapter) handlePresence(evt *events.Presence) {
	if evt == nil || a.callbacks.OnPresence == nil {
		return
	}
	state := domain.PresenceStateOnline
	if evt.Unavailable {
		state = domain.PresenceStateOffline
	}
	lastSeen := ""
	if !evt.LastSeen.IsZero() {
		lastSeen = domain.FormatTimestamp(evt.LastSeen)
	}
	jid := evt.From.ToNonAD().String()
	a.callbacks.OnPresence(jid, jid, "", state, lastSeen)
}

func (a *WhatsmeowAdapter) handleHistorySync(evt *events.HistorySync) {
	if evt == nil || evt.Data == nil {
		return
	}
	for _, conv := range evt.Data.GetConversations() {
		chatJID := conv.GetID()
		if chatJID == "" {
			continue
		}
		name := conv.GetName()
		if name == "" {
			name = conv.GetDisplayName()
		}
		if name == "" {
			name = chatJID
		}
		if a.callbacks.OnChat != nil {
			a.callbacks.OnChat(domain.ChatSummary{
				ID:             chatJID,
				AccountID:      a.accountID,
				Title:          name,
				IsGroup:        strings.HasSuffix(chatJID, "@g.us"),
				AvatarColor:    "#1F2E28",
				UnreadCount:    int(conv.GetUnreadCount()),
				IsArchived:     conv.GetArchived(),
				LastActivityAt: nowISO(),
			})
		}
		for _, hm := range conv.GetMessages() {
			wm := hm.GetMessage()
			if wm == nil || wm.GetKey() == nil || wm.GetMessage() == nil {
				continue
			}
			id := wm.GetKey().GetID()
			if id == "" {
				continue
			}
			fromMe := wm.GetKey().GetFromMe()
			sender := wm.GetKey().GetParticipant()
			if sender == "" {
				if fromMe {
					sender = a.OwnerJID()
				} else {
					sender = chatJID
				}
			}
			ts := time.Unix(int64(wm.GetMessageTimestamp()), 0)
			if rec, ok := convertWAMessage(a.accountID, chatJID, sender, wm.GetPushName(), id, fromMe, ts, wm.GetMessage()); ok && a.callbacks.OnMessage != nil {
				a.callbacks.OnMessage(rec)
			}
		}
	}
}

func convertWAMessage(accountID, chatJID, senderJID, senderName, msgID string, fromMe bool, ts time.Time, msg *waE2E.Message) (domain.MessageRecord, bool) {
	if msg == nil {
		return domain.MessageRecord{}, false
	}

	// Unwrap container envelopes.
	for {
		switch {
		case msg.GetDeviceSentMessage() != nil && msg.GetDeviceSentMessage().GetMessage() != nil:
			msg = msg.GetDeviceSentMessage().GetMessage()
		case msg.GetEphemeralMessage() != nil && msg.GetEphemeralMessage().GetMessage() != nil:
			msg = msg.GetEphemeralMessage().GetMessage()
		case msg.GetViewOnceMessage() != nil && msg.GetViewOnceMessage().GetMessage() != nil:
			msg = msg.GetViewOnceMessage().GetMessage()
		case msg.GetViewOnceMessageV2() != nil && msg.GetViewOnceMessageV2().GetMessage() != nil:
			msg = msg.GetViewOnceMessageV2().GetMessage()
		case msg.GetDocumentWithCaptionMessage() != nil && msg.GetDocumentWithCaptionMessage().GetMessage() != nil:
			msg = msg.GetDocumentWithCaptionMessage().GetMessage()
		default:
			goto doneUnwrap
		}
	}
doneUnwrap:

	rec := domain.MessageRecord{
		ID:         msgID,
		ChatID:     chatJID,
		AccountID:  accountID,
		SenderID:   senderJID,
		SenderName: senderName,
		FromMe:     fromMe,
		Kind:       domain.MessageKindText,
		Status:     domain.MessageStatusDelivered,
		Reactions:  []domain.Reaction{},
		CreatedAt:  domain.FormatTimestamp(ts),
	}
	if fromMe {
		rec.Status = domain.MessageStatusSent
	}

	var ci *waE2E.ContextInfo
	switch {
	case msg.GetConversation() != "":
		rec.Body = msg.GetConversation()
	case msg.GetExtendedTextMessage() != nil:
		rec.Body = msg.GetExtendedTextMessage().GetText()
		ci = msg.GetExtendedTextMessage().GetContextInfo()
	case msg.GetImageMessage() != nil:
		im := msg.GetImageMessage()
		rec.Kind = domain.MessageKindImage
		rec.Body = im.GetCaption()
		rec.Media = &domain.MediaAttachment{
			MediaID:   msgID,
			Kind:      "image",
			MimeType:  im.GetMimetype(),
			Caption:   im.GetCaption(),
			SizeBytes: int64(im.GetFileLength()),
			Width:     int(im.GetWidth()),
			Height:    int(im.GetHeight()),
		}
		ci = im.GetContextInfo()
	case msg.GetVideoMessage() != nil:
		vm := msg.GetVideoMessage()
		rec.Kind = domain.MessageKindVideo
		rec.Body = vm.GetCaption()
		rec.Media = &domain.MediaAttachment{
			MediaID:    msgID,
			Kind:       "video",
			MimeType:   vm.GetMimetype(),
			Caption:    vm.GetCaption(),
			SizeBytes:  int64(vm.GetFileLength()),
			Width:      int(vm.GetWidth()),
			Height:     int(vm.GetHeight()),
			DurationMs: int(vm.GetSeconds()) * 1000,
		}
		ci = vm.GetContextInfo()
	case msg.GetAudioMessage() != nil:
		am := msg.GetAudioMessage()
		if am.GetPTT() {
			rec.Kind = domain.MessageKindVoice
			rec.VoiceNote = &domain.VoiceNote{
				MediaID:    msgID,
				MimeType:   am.GetMimetype(),
				DurationMs: int(am.GetSeconds()) * 1000,
				Waveform:   []float64{},
			}
		} else {
			rec.Kind = domain.MessageKindAudio
			rec.Media = &domain.MediaAttachment{
				MediaID:    msgID,
				Kind:       "audio",
				MimeType:   am.GetMimetype(),
				SizeBytes:  int64(am.GetFileLength()),
				DurationMs: int(am.GetSeconds()) * 1000,
			}
		}
		ci = am.GetContextInfo()
	case msg.GetDocumentMessage() != nil:
		dm := msg.GetDocumentMessage()
		rec.Kind = domain.MessageKindDocument
		rec.Body = dm.GetCaption()
		rec.Media = &domain.MediaAttachment{
			MediaID:   msgID,
			Kind:      "document",
			MimeType:  dm.GetMimetype(),
			FileName:  dm.GetFileName(),
			Caption:   dm.GetCaption(),
			SizeBytes: int64(dm.GetFileLength()),
		}
		ci = dm.GetContextInfo()
	case msg.GetStickerMessage() != nil:
		sm := msg.GetStickerMessage()
		rec.Kind = domain.MessageKindSticker
		rec.Media = &domain.MediaAttachment{
			MediaID:   msgID,
			Kind:      "sticker",
			MimeType:  sm.GetMimetype(),
			SizeBytes: int64(sm.GetFileLength()),
			Width:     int(sm.GetWidth()),
			Height:    int(sm.GetHeight()),
		}
		ci = sm.GetContextInfo()
	default:
		poll := msg.GetPollCreationMessage()
		if poll == nil {
			poll = msg.GetPollCreationMessageV2()
		}
		if poll == nil {
			poll = msg.GetPollCreationMessageV3()
		}
		if poll == nil {
			poll = msg.GetPollCreationMessageV5()
		}
		if poll == nil {
			poll = msg.GetPollCreationMessageV6()
		}
		if poll == nil {
			return domain.MessageRecord{}, false
		}
		rec.Kind = domain.MessageKindPoll
		rec.Body = poll.GetName()
		opts := make([]domain.PollOption, 0, len(poll.GetOptions()))
		for i, o := range poll.GetOptions() {
			opts = append(opts, domain.PollOption{
				ID:       fmt.Sprintf("opt-%d", i+1),
				Label:    o.GetOptionName(),
				VoterIDs: []string{},
			})
		}
		rec.Poll = &domain.PollData{
			Question:    poll.GetName(),
			MultiSelect: poll.GetSelectableOptionsCount() != 1,
			Options:     opts,
			TotalVotes:  0,
		}
		ci = poll.GetContextInfo()
	}

	if ci != nil && ci.GetStanzaID() != "" {
		rec.ReplyToMessageID = ci.GetStanzaID()
	}

	dirSrc := rec.Body
	if dirSrc == "" && rec.Poll != nil {
		dirSrc = rec.Poll.Question
	}
	rec.Dir = domain.TextDirection(text.DetectDirection(dirSrc))
	return rec, true
}

func extractWALabel(msg *waE2E.Message) string {
	if msg == nil {
		return ""
	}
	switch {
	case msg.GetConversation() != "":
		return msg.GetConversation()
	case msg.GetExtendedTextMessage() != nil:
		return msg.GetExtendedTextMessage().GetText()
	case msg.GetImageMessage() != nil:
		return msg.GetImageMessage().GetCaption()
	case msg.GetVideoMessage() != nil:
		return msg.GetVideoMessage().GetCaption()
	case msg.GetDocumentMessage() != nil:
		return msg.GetDocumentMessage().GetCaption()
	default:
		return ""
	}
}

func parseNonADJID(raw string) (types.JID, error) {
	jid, err := types.ParseJID(raw)
	if err != nil {
		return types.JID{}, domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("invalid JID %q: %v", raw, err), false)
	}
	return jid.ToNonAD(), nil
}
