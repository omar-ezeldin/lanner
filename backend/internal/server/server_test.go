package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/wa"
)

type spyPresenceClient struct {
	mu        sync.Mutex
	presences []domain.OutboundPresenceState
	connected bool
}

func (s *spyPresenceClient) Connect(context.Context) error                              { return nil }
func (s *spyPresenceClient) Disconnect() error                                          { return nil }
func (s *spyPresenceClient) PairQR(context.Context) (<-chan wa.QRCodeEvent, error)      { return nil, nil }
func (s *spyPresenceClient) PairPhone(context.Context, string) (string, error)          { return "", nil }
func (s *spyPresenceClient) EditMessage(context.Context, string, string, string) error  { return nil }
func (s *spyPresenceClient) DeleteMessage(context.Context, string, string) error        { return nil }
func (s *spyPresenceClient) SendReaction(context.Context, string, string, bool, string, string) error {
	return nil
}
func (s *spyPresenceClient) VotePoll(context.Context, string, string, bool, string, []string) error {
	return nil
}
func (s *spyPresenceClient) IsConnected() bool                                          { return s.connected }
func (s *spyPresenceClient) Close() error                                               { return nil }

func (s *spyPresenceClient) SendMessage(_ context.Context, _ domain.SendMessageInput, msgID string) (wa.SendReceipt, error) {
	return wa.SendReceipt{MessageID: msgID, Timestamp: time.Now().UTC()}, nil
}

func (s *spyPresenceClient) SendPresence(_ context.Context, _ string, state domain.OutboundPresenceState) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.presences = append(s.presences, state)
	return nil
}

func doJSON(t *testing.T, client *http.Client, method, url, token string, body any) *http.Response {
	t.Helper()
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, url, reader)
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s failed: %v", method, url, err)
	}
	return resp
}

func decodeResp[T any](t *testing.T, resp *http.Response, wantStatus int) T {
	t.Helper()
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != wantStatus {
		t.Fatalf("status got %d want %d; body=%s", resp.StatusCode, wantStatus, string(raw))
	}
	var out T
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("unmarshal response failed: %v; body=%s", err, string(raw))
	}
	return out
}

func TestServerAuthAndCORS(t *testing.T) {
	mgr, err := wa.NewManager(t.TempDir())
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer func() { _ = mgr.Close() }()
	if err := mgr.SeedDemo(); err != nil {
		t.Fatalf("SeedDemo: %v", err)
	}

	const secret = "lanner-test-token-42"
	srv := New(mgr, Config{AuthToken: secret})
	defer srv.Close()
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// 1. OPTIONS preflight skips auth and grants CORS for allowed origin.
	req, _ := http.NewRequest(http.MethodOptions, ts.URL+"/api/accounts", nil)
	req.Header.Set("Origin", "http://localhost:5173")
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatalf("OPTIONS failed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("expected 204 for preflight, got %d", resp.StatusCode)
	}
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "http://localhost:5173" {
		t.Fatalf("unexpected ACAO header: %q", got)
	}

	// 2. Disallowed origin must NOT receive Access-Control-Allow-Origin.
	req2, _ := http.NewRequest(http.MethodOptions, ts.URL+"/api/accounts", nil)
	req2.Header.Set("Origin", "https://evil.example")
	resp2, _ := ts.Client().Do(req2)
	resp2.Body.Close()
	if got := resp2.Header.Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("disallowed origin received ACAO: %q", got)
	}

	// 3. Missing/wrong bearer token returns 401 UNAUTHORIZED structured error.
	unauth := doJSON(t, ts.Client(), http.MethodGet, ts.URL+"/api/accounts", "", nil)
	errBody := decodeResp[struct {
		Error domain.TransportError `json:"error"`
	}](t, unauth, http.StatusUnauthorized)
	if errBody.Error.Code != domain.ErrCodeUnauthorized {
		t.Fatalf("expected UNAUTHORIZED code, got %q", errBody.Error.Code)
	}

	// 4. Correct bearer token succeeds.
	okResp := doJSON(t, ts.Client(), http.MethodGet, ts.URL+"/api/accounts", secret, nil)
	accounts := decodeResp[[]domain.AccountSummary](t, okResp, http.StatusOK)
	if len(accounts) != 2 {
		t.Fatalf("expected 2 accounts, got %d", len(accounts))
	}

	// 5. WebSocket rejects missing token, accepts ?token=<secret>.
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	if _, respWS, err := websocket.Dial(context.Background(), wsURL, nil); err == nil {
		t.Fatal("expected WS dial without token to fail")
	} else if respWS != nil && respWS.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected WS 401, got %d", respWS.StatusCode)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, wsURL+"?token="+secret, nil)
	if err != nil {
		t.Fatalf("WS dial with token failed: %v", err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")
}

func TestServerAllRoutesAndLiveWebSocket(t *testing.T) {
	mgr, err := wa.NewManager(t.TempDir())
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer func() { _ = mgr.Close() }()
	if err := mgr.SeedDemo(); err != nil {
		t.Fatalf("SeedDemo: %v", err)
	}

	spy := &spyPresenceClient{connected: true}
	if err := mgr.AttachClient("acc-personal", spy); err != nil {
		t.Fatalf("AttachClient: %v", err)
	}

	srv := New(mgr, Config{})
	defer srv.Close()
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	c := ts.Client()

	// Connect live WebSocket client first so we capture events end-to-end.
	wsCtx, wsCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer wsCancel()
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	wsConn, _, err := websocket.Dial(wsCtx, wsURL, nil)
	if err != nil {
		t.Fatalf("WS dial failed: %v", err)
	}
	defer wsConn.Close(websocket.StatusNormalClosure, "")

	// Health & bootstrap & accounts
	health := decodeResp[map[string]any](t, doJSON(t, c, "GET", ts.URL+"/api/health", "", nil), 200)
	if health["ok"] != true {
		t.Fatalf("expected ok=true health, got %+v", health)
	}
	boot := decodeResp[domain.BootstrapSnapshot](t, doJSON(t, c, "GET", ts.URL+"/api/bootstrap", "", nil), 200)
	if len(boot.Accounts) != 2 || boot.ActiveAccountID == nil || *boot.ActiveAccountID != "acc-personal" {
		t.Fatalf("unexpected bootstrap: %+v", boot)
	}

	// Chats list & detail
	chatList := decodeResp[struct {
		Items []domain.ChatSummary `json:"items"`
	}](t, doJSON(t, c, "GET", ts.URL+"/api/chats?accountId=acc-personal&filter=all&limit=20", "", nil), 200)
	if len(chatList.Items) < 3 {
		t.Fatalf("expected seeded personal chats, got %d", len(chatList.Items))
	}
	detail := decodeResp[domain.ChatDetails](t, doJSON(t, c, "GET", ts.URL+"/api/chats/detail?accountId=acc-personal&chatId=chat-akram", "", nil), 200)
	if detail.Title != "Akram Sherif" || len(detail.Participants) < 2 {
		t.Fatalf("unexpected chat detail: %+v", detail)
	}

	// Pin / Archive / Mute / Read / Draft / Presence
	pinned := decodeResp[domain.ChatSummary](t, doJSON(t, c, "POST", ts.URL+"/api/chats/pin", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-lanner-core", "pinned": true,
	}), 200)
	if !pinned.IsPinned {
		t.Fatal("expected chat pinned")
	}
	archived := decodeResp[domain.ChatSummary](t, doJSON(t, c, "POST", ts.URL+"/api/chats/archive", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-lanner-core", "archived": true,
	}), 200)
	if !archived.IsArchived {
		t.Fatal("expected chat archived")
	}
	muted := decodeResp[domain.ChatSummary](t, doJSON(t, c, "POST", ts.URL+"/api/chats/mute", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "muted": true,
	}), 200)
	if !muted.IsMuted {
		t.Fatal("expected chat muted")
	}
	if resp := doJSON(t, c, "POST", ts.URL+"/api/chats/read", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram",
	}); resp.StatusCode != 204 {
		t.Fatalf("expected 204 for markRead, got %d", resp.StatusCode)
	} else {
		resp.Body.Close()
	}
	if resp := doJSON(t, c, "POST", ts.URL+"/api/chats/draft", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "text": "Draft note",
	}); resp.StatusCode != 204 {
		t.Fatalf("expected 204 for saveDraft, got %d", resp.StatusCode)
	} else {
		resp.Body.Close()
	}

	// SendPresence must forward composing/recording/paused.
	for _, st := range []string{"composing", "recording", "paused"} {
		resp := doJSON(t, c, "POST", ts.URL+"/api/chats/presence", "", map[string]any{
			"accountId": "acc-personal", "chatId": "chat-akram", "state": st,
		})
		resp.Body.Close()
		if resp.StatusCode != 204 {
			t.Fatalf("expected 204 for presence %s, got %d", st, resp.StatusCode)
		}
	}
	spy.mu.Lock()
	if len(spy.presences) != 3 ||
		spy.presences[0] != domain.OutboundPresenceComposing ||
		spy.presences[1] != domain.OutboundPresenceRecording ||
		spy.presences[2] != domain.OutboundPresencePaused {
		t.Fatalf("unexpected forwarded presences: %+v", spy.presences)
	}
	spy.mu.Unlock()

	// Messages list / send / edit / reaction / star / poll vote / delete
	msgList := decodeResp[struct {
		Items []domain.MessageRecord `json:"items"`
	}](t, doJSON(t, c, "GET", ts.URL+"/api/messages?accountId=acc-personal&chatId=chat-akram&limit=20", "", nil), 200)
	if len(msgList.Items) == 0 {
		t.Fatal("expected seeded messages in chat-akram")
	}

	sent := decodeResp[domain.MessageRecord](t, doJSON(t, c, "POST", ts.URL+"/api/messages", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "clientTempId": "tmp-ws-1", "body": "اختبار البحث في لانر",
	}), 200)
	if sent.Dir != domain.TextDirectionRTL {
		t.Fatalf("expected RTL dir, got %q", sent.Dir)
	}

	edited := decodeResp[domain.MessageRecord](t, doJSON(t, c, "PATCH", ts.URL+"/api/messages", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "messageId": sent.ID, "text": "اختبار البحث في لانر — معدل",
	}), 200)
	if edited.EditedAt == "" {
		t.Fatal("expected editedAt to be set")
	}

	reacted := decodeResp[domain.MessageRecord](t, doJSON(t, c, "POST", ts.URL+"/api/messages/reaction", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "messageId": sent.ID, "emoji": "👍",
	}), 200)
	if len(reacted.Reactions) != 1 {
		t.Fatalf("expected 1 reaction, got %+v", reacted.Reactions)
	}

	starred := decodeResp[domain.MessageRecord](t, doJSON(t, c, "POST", ts.URL+"/api/messages/star", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "messageId": sent.ID, "starred": true,
	}), 200)
	if !starred.IsStarred {
		t.Fatal("expected starred=true")
	}

	voted := decodeResp[domain.MessageRecord](t, doJSON(t, c, "POST", ts.URL+"/api/messages/poll/vote", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-family", "messageId": "p-fam-3", "optionId": "opt-1",
	}), 200)
	if voted.Poll == nil || !voted.Poll.Options[0].VotedByMe {
		t.Fatalf("expected poll vote recorded: %+v", voted.Poll)
	}

	// FTS5 Arabic search
	searchResp := decodeResp[struct {
		Items  []domain.SearchHit `json:"items"`
		TookMs float64            `json:"tookMs"`
	}](t, doJSON(t, c, "GET", ts.URL+"/api/search?accountId=acc-personal&query=معدل", "", nil), 200)
	if len(searchResp.Items) == 0 {
		t.Fatal("expected Arabic FTS5 hit for معدل")
	}

	// Media drawer
	mediaResp := decodeResp[struct {
		Items []domain.MediaItem `json:"items"`
	}](t, doJSON(t, c, "GET", ts.URL+"/api/media?accountId=acc-personal&chatId=chat-akram", "", nil), 200)
	if len(mediaResp.Items) == 0 {
		t.Fatal("expected media/link items in chat-akram")
	}

	// Backups & Export (JSON & HTML)
	bkpList := decodeResp[[]domain.BackupInfo](t, doJSON(t, c, "GET", ts.URL+"/api/backups?accountId=acc-personal", "", nil), 200)
	if len(bkpList) == 0 {
		t.Fatal("expected seeded backup entry")
	}
	createdBkp := decodeResp[domain.BackupInfo](t, doJSON(t, c, "POST", ts.URL+"/api/backups", "", map[string]any{
		"accountId": "acc-personal", "encrypted": false, "includesMedia": true,
	}), 200)
	if createdBkp.SizeBytes == 0 || createdBkp.SHA256 == "" {
		t.Fatalf("unexpected created backup: %+v", createdBkp)
	}
	expJSON := decodeResp[domain.ExportResult](t, doJSON(t, c, "POST", ts.URL+"/api/chats/export", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "format": "json", "includeMedia": true,
	}), 200)
	if expJSON.Format != "json" || expJSON.MessageCount == 0 {
		t.Fatalf("unexpected json export: %+v", expJSON)
	}
	expHTML := decodeResp[domain.ExportResult](t, doJSON(t, c, "POST", ts.URL+"/api/chats/export", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "format": "html",
	}), 200)
	if !strings.Contains(expHTML.ExportContent, "Akram Sherif") {
		t.Fatal("expected chat title in HTML export")
	}

	// Delete message
	deleted := decodeResp[domain.MessageRecord](t, doJSON(t, c, "DELETE", ts.URL+"/api/messages", "", map[string]any{
		"accountId": "acc-personal", "chatId": "chat-akram", "messageId": sent.ID, "scope": "everyone",
	}), 200)
	if !deleted.Deleted {
		t.Fatal("expected deleted=true")
	}

	// Updater routes
	updState := decodeResp[domain.UpdateState](t, doJSON(t, c, "GET", ts.URL+"/api/updater", "", nil), 200)
	if updState.Phase != domain.UpdatePhaseIdle {
		t.Fatalf("expected idle updater phase, got %q", updState.Phase)
	}
	updInfo := decodeResp[*domain.UpdateInfo](t, doJSON(t, c, "POST", ts.URL+"/api/updater/check", "", map[string]any{
		"includeCanary": true,
	}), 200)
	if updInfo == nil || updInfo.Version == "" {
		t.Fatal("expected simulated update info")
	}
	dlState := decodeResp[domain.UpdateState](t, doJSON(t, c, "POST", ts.URL+"/api/updater/download", "", map[string]any{}), 200)
	if dlState.Phase != domain.UpdatePhaseReady {
		t.Fatalf("expected ready updater phase, got %q", dlState.Phase)
	}
	applied := decodeResp[domain.UpdateState](t, doJSON(t, c, "POST", ts.URL+"/api/updater/apply", "", nil), 200)
	if applied.CurrentVersion != updInfo.Version {
		t.Fatalf("expected applied version %q, got %q", updInfo.Version, applied.CurrentVersion)
	}

	// Read live events from WebSocket and verify monotonic seq + message.created + zero typing.changed echoes.
	var (
		gotCreated bool
		prevSeq    int64
	)
	for i := 0; i < 64; i++ {
		readCtx, readCancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		_, payload, err := wsConn.Read(readCtx)
		readCancel()
		if err != nil {
			break
		}
		var ev domain.TransportEvent
		if err := json.Unmarshal(payload, &ev); err != nil {
			t.Fatalf("invalid WS JSON event: %v", err)
		}
		if ev.Seq <= prevSeq {
			t.Fatalf("WS event seq not monotonic: prev=%d cur=%d", prevSeq, ev.Seq)
		}
		prevSeq = ev.Seq
		if ev.Type == "typing.changed" {
			t.Fatalf("outbound sendPresence must not emit typing.changed over WS: %+v", ev)
		}
		if ev.Type == "message.created" && ev.ClientTempID == "tmp-ws-1" {
			gotCreated = true
		}
	}
	if !gotCreated {
		t.Fatal("expected live message.created event over WebSocket")
	}
}

func TestUpdaterApplyConflictAndChunkedEmptyBody(t *testing.T) {
	mgr, err := wa.NewManager(t.TempDir())
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer func() { _ = mgr.Close() }()

	srv := New(mgr, Config{})
	defer srv.Close()
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	c := ts.Client()

	// 1. Apply before any check must return 409 CONFLICT.
	respIdle := doJSON(t, c, http.MethodPost, ts.URL+"/api/updater/apply", "", nil)
	errIdle := decodeResp[struct {
		Error domain.TransportError `json:"error"`
	}](t, respIdle, http.StatusConflict)
	if errIdle.Error.Code != domain.ErrCodeConflict {
		t.Fatalf("expected CONFLICT when idle, got %q", errIdle.Error.Code)
	}

	// 2. Check with a chunked empty body (ContentLength == -1, immediate EOF) must succeed cleanly.
	reqCheck, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/updater/check", io.NopCloser(bytes.NewReader(nil)))
	reqCheck.ContentLength = -1
	respCheck, err := c.Do(reqCheck)
	if err != nil {
		t.Fatalf("chunked empty check failed: %v", err)
	}
	upd := decodeResp[*domain.UpdateInfo](t, respCheck, http.StatusOK)
	if upd == nil || upd.Version == "" {
		t.Fatalf("expected canary update info from empty chunked check, got %+v", upd)
	}

	// 3. Apply while update is only "available" (not yet downloaded/"ready") must return 409 CONFLICT.
	respAvail := doJSON(t, c, http.MethodPost, ts.URL+"/api/updater/apply", "", nil)
	errAvail := decodeResp[struct {
		Error domain.TransportError `json:"error"`
	}](t, respAvail, http.StatusConflict)
	if errAvail.Error.Code != domain.ErrCodeConflict {
		t.Fatalf("expected CONFLICT before download, got %q", errAvail.Error.Code)
	}

	// 4. Download with a chunked empty body must succeed and transition to ready.
	reqDL, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/updater/download", io.NopCloser(bytes.NewReader(nil)))
	reqDL.ContentLength = -1
	respDL, err := c.Do(reqDL)
	if err != nil {
		t.Fatalf("chunked empty download failed: %v", err)
	}
	dlState := decodeResp[domain.UpdateState](t, respDL, http.StatusOK)
	if dlState.Phase != domain.UpdatePhaseReady {
		t.Fatalf("expected ready phase after download, got %q", dlState.Phase)
	}

	// 5. Apply once ready succeeds.
	applied := decodeResp[domain.UpdateState](t, doJSON(t, c, http.MethodPost, ts.URL+"/api/updater/apply", "", nil), http.StatusOK)
	if applied.CurrentVersion != upd.Version {
		t.Fatalf("expected version %q after apply, got %q", upd.Version, applied.CurrentVersion)
	}
}
