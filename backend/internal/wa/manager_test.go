package wa

import (
	"context"
	"crypto/sha256"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/backup"
	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

type fakeClient struct {
	mu           sync.Mutex
	connected    bool
	closed       bool
	checkpointed bool

	sentMessages []domain.SendMessageInput
	edited       []struct{ chatJID, msgID, text string }
	deleted      []struct{ chatJID, msgID string }
	reactions    []struct {
		chatJID, senderJID, msgID, emoji string
		fromMe                           bool
	}
	pollVotes []struct {
		chatJID, senderJID, msgID string
		fromMe                    bool
		options                   []string
	}
	presences []struct {
		chatJID string
		state   domain.OutboundPresenceState
	}

	reactionErr error
	votePollErr error
}

func (f *fakeClient) Connect(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.connected = true
	return nil
}

func (f *fakeClient) Disconnect() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.connected = false
	return nil
}

func (f *fakeClient) PairQR(context.Context) (<-chan QRCodeEvent, error) {
	ch := make(chan QRCodeEvent, 2)
	ch <- QRCodeEvent{Event: "code", Code: "fake-qr-payload"}
	ch <- QRCodeEvent{Event: "success"}
	close(ch)
	return ch, nil
}

func (f *fakeClient) PairPhone(context.Context, string) (string, error) {
	return "ABCD-EFGH", nil
}

func (f *fakeClient) SendMessage(_ context.Context, input domain.SendMessageInput, msgID string) (SendReceipt, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.connected {
		return SendReceipt{}, domain.NewTransportError(domain.ErrCodeDisconnected, "offline", true)
	}
	f.sentMessages = append(f.sentMessages, input)
	return SendReceipt{MessageID: msgID, Timestamp: time.Now().UTC()}, nil
}

// tookAt is when the fake WhatsApp takes every change.
var tookAt = time.Date(2026, 7, 1, 9, 0, 0, 0, time.UTC)

func (f *fakeClient) EditMessage(_ context.Context, chatJID, msgID, text string, _ []domain.Mention) (time.Time, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.edited = append(f.edited, struct{ chatJID, msgID, text string }{chatJID, msgID, text})
	return tookAt, nil
}

func (f *fakeClient) DeleteMessage(_ context.Context, chatJID, msgID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.deleted = append(f.deleted, struct{ chatJID, msgID string }{chatJID, msgID})
	return nil
}

func (f *fakeClient) SendReaction(_ context.Context, chatJID, senderJID string, fromMe bool, msgID, emoji string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.reactionErr != nil {
		return f.reactionErr
	}
	f.reactions = append(f.reactions, struct {
		chatJID, senderJID, msgID, emoji string
		fromMe                           bool
	}{chatJID, senderJID, msgID, emoji, fromMe})
	return nil
}

func (f *fakeClient) VotePoll(_ context.Context, chatJID, senderJID string, fromMe bool, msgID string, optionLabels []string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.votePollErr != nil {
		return f.votePollErr
	}
	cp := append([]string(nil), optionLabels...)
	f.pollVotes = append(f.pollVotes, struct {
		chatJID, senderJID, msgID string
		fromMe                    bool
		options                   []string
	}{chatJID, senderJID, msgID, fromMe, cp})
	return nil
}

func (f *fakeClient) SendPresence(_ context.Context, chatJID string, state domain.OutboundPresenceState) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.presences = append(f.presences, struct {
		chatJID string
		state   domain.OutboundPresenceState
	}{chatJID, state})
	return nil
}

func (f *fakeClient) IsConnected() bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.connected
}

func (f *fakeClient) Checkpoint() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.checkpointed = true
	return nil
}

func (f *fakeClient) Close() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.closed = true
	f.connected = false
	return nil
}

func TestManagerMultiAccountIsolationAndForwarding(t *testing.T) {
	ctx := context.Background()
	tmpDir := t.TempDir()

	mgr, err := NewManager(tmpDir)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer func() { _ = mgr.Close() }()

	if _, err := mgr.CreateAccount(AccountConfig{ID: "acc-a", Label: "Personal", DisplayName: "Karim A"}); err != nil {
		t.Fatalf("CreateAccount A: %v", err)
	}
	if _, err := mgr.CreateAccount(AccountConfig{ID: "acc-b", Label: "Work", DisplayName: "Karim B"}); err != nil {
		t.Fatalf("CreateAccount B: %v", err)
	}

	fakeA := &fakeClient{connected: true}
	fakeB := &fakeClient{connected: true}
	if err := mgr.AttachClient("acc-a", fakeA); err != nil {
		t.Fatalf("AttachClient A: %v", err)
	}
	if err := mgr.AttachClient("acc-b", fakeB); err != nil {
		t.Fatalf("AttachClient B: %v", err)
	}

	// Capture emitted events with sequence ordering.
	var (
		eventsMu sync.Mutex
		events   []domain.TransportEvent
	)
	unsub := mgr.Subscribe(func(evt domain.TransportEvent) {
		eventsMu.Lock()
		events = append(events, evt)
		eventsMu.Unlock()
	})
	defer unsub()

	// Seed one isolated chat per account.
	stA, _ := mgr.GetStore("acc-a")
	stB, _ := mgr.GetStore("acc-b")
	if err := stA.UpsertChat(domain.ChatSummary{ID: "chat-1@s.whatsapp.net", Title: "Ziad", LastActivityAt: "2026-12-20T10:00:00Z"}); err != nil {
		t.Fatalf("upsert chat A: %v", err)
	}
	if err := stB.UpsertChat(domain.ChatSummary{ID: "chat-2@s.whatsapp.net", Title: "Release Ops", LastActivityAt: "2026-12-20T10:00:00Z"}); err != nil {
		t.Fatalf("upsert chat B: %v", err)
	}

	// Verify strict disk isolation.
	if _, err := os.Stat(filepath.Join(tmpDir, "accounts", "acc-a", "messages.db")); err != nil {
		t.Fatalf("expected acc-a messages.db: %v", err)
	}
	if _, err := os.Stat(filepath.Join(tmpDir, "accounts", "acc-b", "messages.db")); err != nil {
		t.Fatalf("expected acc-b messages.db: %v", err)
	}

	// Cross-account lookup must return NOT_FOUND.
	if _, err := mgr.GetChat("acc-a", "chat-2@s.whatsapp.net"); err == nil {
		t.Fatal("expected NOT_FOUND when accessing acc-b chat from acc-a")
	}

	// Send text message in acc-a.
	msg, err := mgr.SendMessage(ctx, domain.SendMessageInput{
		AccountID:    "acc-a",
		ChatID:       "chat-1@s.whatsapp.net",
		ClientTempID: "tmp-1",
		Body:         "مرحبا زياد — testing Lanner Phase 2",
	})
	if err != nil {
		t.Fatalf("SendMessage: %v", err)
	}
	if msg.Dir != domain.TextDirectionRTL {
		t.Fatalf("expected RTL direction, got %q", msg.Dir)
	}

	// Send poll message in acc-a and vote.
	pollMsg, err := mgr.SendMessage(ctx, domain.SendMessageInput{
		AccountID: "acc-a",
		ChatID:    "chat-1@s.whatsapp.net",
		Kind:      domain.MessageKindPoll,
		Body:      "Meeting time?",
		Poll: &domain.SendMessagePollInput{
			Question:    "Meeting time?",
			Options:     []string{"Morning", "Evening"},
			MultiSelect: false,
		},
	})
	if err != nil {
		t.Fatalf("SendMessage poll: %v", err)
	}
	voted, err := mgr.VotePoll(ctx, "acc-a", "chat-1@s.whatsapp.net", pollMsg.ID, "opt-2")
	if err != nil {
		t.Fatalf("VotePoll: %v", err)
	}
	if voted.Poll == nil || voted.Poll.TotalVotes != 1 || !voted.Poll.Options[1].VotedByMe {
		t.Fatalf("unexpected poll state after vote: %+v", voted.Poll)
	}

	// Edit, react, star, delete.
	edited, err := mgr.EditMessage(ctx, "acc-a", "chat-1@s.whatsapp.net", msg.ID, "أهلاً زياد — updated text", nil)
	if err != nil {
		t.Fatalf("EditMessage: %v", err)
	}
	if at, _ := time.Parse(time.RFC3339, edited.EditedAt); !at.Equal(tookAt) || !strings.Contains(edited.Body, "updated text") {
		t.Fatalf("unexpected edited message: %+v", edited)
	}

	reacted, err := mgr.ToggleReaction(ctx, "acc-a", "chat-1@s.whatsapp.net", msg.ID, "🔥")
	if err != nil {
		t.Fatalf("ToggleReaction: %v", err)
	}
	if len(reacted.Reactions) != 1 || reacted.Reactions[0].Emoji != "🔥" {
		t.Fatalf("unexpected reactions: %+v", reacted.Reactions)
	}

	// Outbound presence: composing, recording, paused MUST reach fakeA and MUST NOT emit typing.changed.
	for _, st := range []domain.OutboundPresenceState{
		domain.OutboundPresenceComposing,
		domain.OutboundPresenceRecording,
		domain.OutboundPresencePaused,
	} {
		if err := mgr.SendPresence(ctx, "acc-a", "chat-1@s.whatsapp.net", st); err != nil {
			t.Fatalf("SendPresence(%s): %v", st, err)
		}
	}

	fakeA.mu.Lock()
	if len(fakeA.sentMessages) != 2 {
		t.Fatalf("expected 2 sentMessages on fakeA, got %d", len(fakeA.sentMessages))
	}
	if len(fakeA.edited) != 1 || len(fakeA.reactions) != 1 || len(fakeA.pollVotes) != 1 {
		t.Fatalf("unexpected forwarding counts: edited=%d reactions=%d pollVotes=%d",
			len(fakeA.edited), len(fakeA.reactions), len(fakeA.pollVotes))
	}
	if len(fakeA.pollVotes[0].options) != 1 || fakeA.pollVotes[0].options[0] != "Evening" {
		t.Fatalf("unexpected pollVote options forwarded: %+v", fakeA.pollVotes[0].options)
	}
	if !fakeA.pollVotes[0].fromMe || fakeA.pollVotes[0].senderJID != "me" {
		t.Fatalf("unexpected pollVote target sender metadata: %+v", fakeA.pollVotes[0])
	}
	if !fakeA.reactions[0].fromMe || fakeA.reactions[0].senderJID != "me" {
		t.Fatalf("unexpected reaction target sender metadata: %+v", fakeA.reactions[0])
	}
	if len(fakeA.presences) != 3 ||
		fakeA.presences[0].state != domain.OutboundPresenceComposing ||
		fakeA.presences[1].state != domain.OutboundPresenceRecording ||
		fakeA.presences[2].state != domain.OutboundPresencePaused {
		t.Fatalf("unexpected outbound presences: %+v", fakeA.presences)
	}
	fakeA.mu.Unlock()

	fakeB.mu.Lock()
	if len(fakeB.sentMessages) != 0 || len(fakeB.presences) != 0 {
		t.Fatalf("acc-b client must remain completely isolated; got sent=%d presences=%d",
			len(fakeB.sentMessages), len(fakeB.presences))
	}
	fakeB.mu.Unlock()

	// Delete message for everyone.
	deleted, err := mgr.DeleteMessage(ctx, "acc-a", "chat-1@s.whatsapp.net", msg.ID, "everyone")
	if err != nil {
		t.Fatalf("DeleteMessage: %v", err)
	}
	if !deleted.Deleted || deleted.DeletedScope != "everyone" {
		t.Fatalf("unexpected deleted message: %+v", deleted)
	}
	fakeA.mu.Lock()
	if len(fakeA.deleted) != 1 {
		t.Fatalf("expected 1 remote revoke on fakeA, got %d", len(fakeA.deleted))
	}
	fakeA.mu.Unlock()

	// Confirm NO typing.changed event was echoed back for outbound SendPresence.
	eventsMu.Lock()
	var prevSeq int64
	for _, ev := range events {
		if ev.Type == "typing.changed" {
			t.Fatalf("outbound SendPresence must NOT echo back as inbound typing.changed: %+v", ev)
		}
		if ev.Seq <= prevSeq {
			t.Fatalf("event seq not strictly monotonic: prev=%d cur=%d", prevSeq, ev.Seq)
		}
		prevSeq = ev.Seq
	}
	eventsMu.Unlock()

	// Verify inbound presence callback DOES emit typing.changed.
	mgr.CallbacksFor("acc-a").OnPresence("chat-1@s.whatsapp.net", "user-ziad", "Ziad", domain.PresenceStateTyping, "")
	eventsMu.Lock()
	foundTyping := false
	for _, ev := range events {
		if ev.Type == "typing.changed" && ev.State == string(domain.PresenceStateTyping) {
			foundTyping = true
		}
	}
	eventsMu.Unlock()
	if !foundTyping {
		t.Fatal("expected inbound OnPresence to emit typing.changed")
	}

	// Backup & export.
	bkp, err := mgr.CreateBackup("acc-a", true, true, "test-passphrase-123")
	if err != nil {
		t.Fatalf("CreateBackup: %v", err)
	}
	if !bkp.Encrypted {
		t.Fatal("expected encrypted backup")
	}
	if _, err := backup.VerifyFile(bkp.FilePath, "test-passphrase-123"); err != nil {
		t.Fatalf("VerifyFile: %v", err)
	}
	expHTML, err := mgr.ExportChat("acc-a", "chat-1@s.whatsapp.net", "html", false)
	if err != nil {
		t.Fatalf("ExportChat html: %v", err)
	}
	if !strings.Contains(expHTML.ExportContent, "<!DOCTYPE html>") {
		t.Fatal("expected standalone HTML export")
	}

	// CheckpointAll & Close must flush SQLite WAL and client checkpoints.
	if err := mgr.CheckpointAll(); err != nil {
		t.Fatalf("CheckpointAll: %v", err)
	}
	if err := mgr.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	fakeA.mu.Lock()
	if !fakeA.checkpointed || !fakeA.closed {
		t.Fatalf("expected fakeA checkpointed & closed; got checkpointed=%t closed=%t", fakeA.checkpointed, fakeA.closed)
	}
	fakeA.mu.Unlock()
}

func TestManagerSeedDemoAndArabicSearch(t *testing.T) {
	tmpDir := t.TempDir()
	mgr, err := NewManager(tmpDir)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer func() { _ = mgr.Close() }()

	if err := mgr.SeedDemo(); err != nil {
		t.Fatalf("SeedDemo: %v", err)
	}
	// Calling SeedDemo twice must be idempotent.
	if err := mgr.SeedDemo(); err != nil {
		t.Fatalf("SeedDemo second run: %v", err)
	}

	accounts := mgr.ListAccounts()
	if len(accounts) != 2 {
		t.Fatalf("expected 2 seeded accounts, got %d", len(accounts))
	}

	// Search Arabic text in Personal account.
	hits, _, err := mgr.SearchMessages("acc-personal", "المسقعة", "", "", 10)
	if err != nil {
		t.Fatalf("SearchMessages arabic: %v", err)
	}
	if len(hits) == 0 {
		t.Fatal("expected Arabic FTS5 hit for المسقعة in acc-personal")
	}

	// Confirm strict isolation: Personal query must not appear in Work account.
	workHits, _, err := mgr.SearchMessages("acc-work", "المسقعة", "", "", 10)
	if err != nil {
		t.Fatalf("SearchMessages work: %v", err)
	}
	if len(workHits) != 0 {
		t.Fatalf("expected 0 hits in acc-work for personal-only message, got %d", len(workHits))
	}
}

func TestToggleReactionAndVotePollNoMutationOnClientError(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(t.TempDir())
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer func() { _ = mgr.Close() }()

	if _, err := mgr.CreateAccount(AccountConfig{ID: "acc-err", Label: "Err", DisplayName: "Karim"}); err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	boom := domain.NewTransportError(domain.ErrCodeDisconnected, "not connected", true)
	fake := &fakeClient{
		connected:   false,
		reactionErr: boom,
		votePollErr: boom,
	}
	if err := mgr.AttachClient("acc-err", fake); err != nil {
		t.Fatalf("AttachClient: %v", err)
	}

	st, _ := mgr.GetStore("acc-err")
	const chatID = "group-1@g.us"
	const senderJID = "201001112233@s.whatsapp.net"
	if err := st.UpsertChat(domain.ChatSummary{ID: chatID, Title: "Team", IsGroup: true}); err != nil {
		t.Fatalf("UpsertChat: %v", err)
	}
	if err := st.UpsertMessagesBatch([]domain.MessageRecord{
		{
			ID: "m-in", ChatID: chatID, AccountID: "acc-err",
			SenderID: senderJID, SenderName: "Ziad", FromMe: false,
			Kind: domain.MessageKindText, Body: "Hello group", Reactions: []domain.Reaction{},
		},
		{
			ID: "poll-in", ChatID: chatID, AccountID: "acc-err",
			SenderID: senderJID, SenderName: "Ziad", FromMe: false,
			Kind: domain.MessageKindPoll, Body: "Lunch?",
			Poll: &domain.PollData{
				Question:    "Lunch?",
				MultiSelect: false,
				Options: []domain.PollOption{
					{ID: "opt-1", Label: "Koshary", VoterIDs: []string{}},
					{ID: "opt-2", Label: "Shawarma", VoterIDs: []string{}},
				},
			},
		},
	}); err != nil {
		t.Fatalf("UpsertMessagesBatch: %v", err)
	}

	var updatedEvents int
	unsub := mgr.Subscribe(func(evt domain.TransportEvent) {
		if evt.Type == "message.updated" {
			updatedEvents++
		}
	})
	defer unsub()

	if _, err := mgr.ToggleReaction(ctx, "acc-err", chatID, "m-in", "🔥"); !errors.Is(err, boom) {
		t.Fatalf("expected boom error from ToggleReaction, got %v", err)
	}
	gotMsg, err := st.GetMessage("m-in")
	if err != nil {
		t.Fatalf("GetMessage m-in: %v", err)
	}
	if len(gotMsg.Reactions) != 0 {
		t.Fatalf("SQLite reaction must stay empty on failed send, got %+v", gotMsg.Reactions)
	}

	if _, err := mgr.VotePoll(ctx, "acc-err", chatID, "poll-in", "opt-1"); !errors.Is(err, boom) {
		t.Fatalf("expected boom error from VotePoll, got %v", err)
	}
	gotPoll, err := st.GetMessage("poll-in")
	if err != nil {
		t.Fatalf("GetMessage poll-in: %v", err)
	}
	if gotPoll.Poll == nil || gotPoll.Poll.TotalVotes != 0 || gotPoll.Poll.Options[0].VotedByMe {
		t.Fatalf("SQLite poll must stay unchanged on failed send, got %+v", gotPoll.Poll)
	}
	if updatedEvents != 0 {
		t.Fatalf("expected 0 message.updated events on failed remote calls, got %d", updatedEvents)
	}

	// Once remote succeeds, verify real sender JID & fromMe=false are passed to client.
	fake.mu.Lock()
	fake.reactionErr = nil
	fake.votePollErr = nil
	fake.connected = true
	fake.mu.Unlock()

	if _, err := mgr.ToggleReaction(ctx, "acc-err", chatID, "m-in", "🔥"); err != nil {
		t.Fatalf("ToggleReaction after reconnect: %v", err)
	}
	if _, err := mgr.VotePoll(ctx, "acc-err", chatID, "poll-in", "opt-2"); err != nil {
		t.Fatalf("VotePoll after reconnect: %v", err)
	}
	fake.mu.Lock()
	if len(fake.reactions) != 1 || fake.reactions[0].senderJID != senderJID || fake.reactions[0].fromMe {
		t.Fatalf("expected reaction to pass real senderJID=%s fromMe=false, got %+v", senderJID, fake.reactions)
	}
	if len(fake.pollVotes) != 1 || fake.pollVotes[0].senderJID != senderJID || fake.pollVotes[0].fromMe {
		t.Fatalf("expected pollVote to pass real senderJID=%s fromMe=false, got %+v", senderJID, fake.pollVotes)
	}
	fake.mu.Unlock()
}

func TestInboundPollVoteHashesUpdatesPollAndEmitsEvent(t *testing.T) {
	mgr, err := NewManager(t.TempDir())
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer func() { _ = mgr.Close() }()

	if _, err := mgr.CreateAccount(AccountConfig{ID: "acc-poll", Label: "Poll", DisplayName: "Karim"}); err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	st, _ := mgr.GetStore("acc-poll")
	const chatID = "group-poll@g.us"
	if err := st.UpsertChat(domain.ChatSummary{ID: chatID, Title: "Poll Group", IsGroup: true}); err != nil {
		t.Fatalf("UpsertChat: %v", err)
	}
	if err := st.UpsertMessage(domain.MessageRecord{
		ID: "poll-1", ChatID: chatID, AccountID: "acc-poll",
		SenderID: "201001112233@s.whatsapp.net", Kind: domain.MessageKindPoll, Body: "Day?",
		Poll: &domain.PollData{
			Question:    "Day?",
			MultiSelect: true,
			Options: []domain.PollOption{
				{ID: "opt-1", Label: "Thu", VoterIDs: []string{}},
				{ID: "opt-2", Label: "Fri", VoterIDs: []string{}},
			},
		},
	}); err != nil {
		t.Fatalf("UpsertMessage: %v", err)
	}

	var emitted []domain.TransportEvent
	unsub := mgr.Subscribe(func(evt domain.TransportEvent) {
		if evt.Type == "message.updated" {
			emitted = append(emitted, evt)
		}
	})
	defer unsub()

	cb := mgr.CallbacksFor("acc-poll")
	thuHash := sha256.Sum256([]byte("Thu"))
	friHash := sha256.Sum256([]byte("Fri"))

	// Unknown poll ID must fail gracefully without emitting.
	cb.OnPollVote(chatID, "missing-poll", "u1", [][]byte{thuHash[:]})
	if len(emitted) != 0 {
		t.Fatalf("expected no event for missing poll, got %d", len(emitted))
	}

	// Vote for both options.
	cb.OnPollVote(chatID, "poll-1", "me", [][]byte{thuHash[:], friHash[:]})
	if len(emitted) != 1 || emitted[0].Message == nil || emitted[0].Message.Poll == nil {
		t.Fatalf("expected message.updated with poll payload, got %+v", emitted)
	}
	p := emitted[0].Message.Poll
	if p.TotalVotes != 2 || !p.Options[0].VotedByMe || !p.Options[1].VotedByMe {
		t.Fatalf("unexpected poll after multi vote: %+v", p)
	}

	// Change vote to only "Fri".
	cb.OnPollVote(chatID, "poll-1", "me", [][]byte{friHash[:]})
	if len(emitted) != 2 {
		t.Fatalf("expected 2 message.updated events, got %d", len(emitted))
	}
	p = emitted[1].Message.Poll
	if p.TotalVotes != 1 || p.Options[0].VotedByMe || !p.Options[1].VotedByMe {
		t.Fatalf("unexpected poll after vote change: %+v", p)
	}
}
