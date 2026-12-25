package server

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/wa"
)

const (
	// DefaultAddr is the default loopback bind address matching wsTransport.ts.
	DefaultAddr = "127.0.0.1:8787"

	maxJSONBodyBytes = 2 << 20 // 2 MiB
	wsClientBufSize  = 1024
	wsWriteTimeout   = 5 * time.Second
)

// DefaultAllowedOrigins matches Vite dev & preview servers strictly.
var DefaultAllowedOrigins = []string{
	"http://localhost:5173",
	"http://127.0.0.1:5173",
	"http://localhost:4173",
}

// Config configures the local HTTP + WebSocket daemon server.
type Config struct {
	Addr           string
	AuthToken      string
	AllowedOrigins []string
}

type wsClient struct {
	conn *websocket.Conn
	send chan []byte
}

// Server exposes Lanner's 26 HTTP Transport RPC routes, /api/health, and /ws real-time stream.
type Server struct {
	mgr            *wa.Manager
	authToken      string
	allowedOrigins map[string]struct{}
	originPatterns []string
	mux            *http.ServeMux
	httpHandler    http.Handler

	unsubscribe func()

	clientsMu sync.RWMutex
	clients   map[*wsClient]struct{}
	closed    bool

	updaterMu   sync.Mutex
	updateState domain.UpdateState
	demoUpdate  domain.UpdateInfo
}

// New constructs a Server wired to mgr and subscribes to mgr's real-time event fan-out.
func New(mgr *wa.Manager, cfg Config) *Server {
	origins := cfg.AllowedOrigins
	if len(origins) == 0 {
		origins = DefaultAllowedOrigins
	}
	originMap := make(map[string]struct{}, len(origins))
	originPatterns := make([]string, 0, len(origins))
	for _, o := range origins {
		trimmed := strings.TrimSpace(strings.TrimRight(o, "/"))
		if trimmed == "" {
			continue
		}
		originMap[trimmed] = struct{}{}
		originPatterns = append(originPatterns, trimmed)
	}

	demoUpdate := buildSimulatedUpdate()
	s := &Server{
		mgr:            mgr,
		authToken:      strings.TrimSpace(cfg.AuthToken),
		allowedOrigins: originMap,
		originPatterns: originPatterns,
		mux:            http.NewServeMux(),
		clients:        make(map[*wsClient]struct{}),
		demoUpdate:     demoUpdate,
		updateState: domain.UpdateState{
			CurrentVersion:  mgr.AppVersion(),
			Channel:         mgr.Channel(),
			Phase:           domain.UpdatePhaseIdle,
			AvailableUpdate: nil,
			Progress:        0,
			BytesDownloaded: 0,
			TotalBytes:      0,
		},
	}

	s.registerRoutes()
	s.httpHandler = s.withCORSAndAuth(s.mux)
	s.unsubscribe = mgr.Subscribe(s.broadcastEvent)
	return s
}

// Handler returns the root http.Handler (with CORS and optional Bearer auth middleware).
func (s *Server) Handler() http.Handler {
	return s.httpHandler
}

// Close unsubscribes from Manager events and cleanly closes all connected WebSocket clients.
func (s *Server) Close() {
	if s.unsubscribe != nil {
		s.unsubscribe()
		s.unsubscribe = nil
	}

	s.clientsMu.Lock()
	if s.closed {
		s.clientsMu.Unlock()
		return
	}
	s.closed = true
	active := make([]*wsClient, 0, len(s.clients))
	for c := range s.clients {
		active = append(active, c)
	}
	s.clients = make(map[*wsClient]struct{})
	s.clientsMu.Unlock()

	for _, c := range active {
		close(c.send)
		_ = c.conn.Close(websocket.StatusGoingAway, "server shutting down")
	}
}

func (s *Server) registerRoutes() {
	// Health & real-time WebSocket stream
	s.mux.HandleFunc("GET /api/health", s.handleHealth)
	s.mux.HandleFunc("GET /ws", s.handleWS)

	// 1-2: Lifecycle & Accounts
	s.mux.HandleFunc("GET /api/bootstrap", s.handleBootstrap)
	s.mux.HandleFunc("GET /api/accounts", s.handleListAccounts)

	// 3-10: Chats
	s.mux.HandleFunc("GET /api/chats", s.handleListChats)
	s.mux.HandleFunc("GET /api/chats/detail", s.handleGetChat)
	s.mux.HandleFunc("POST /api/chats/pin", s.handleTogglePin)
	s.mux.HandleFunc("POST /api/chats/archive", s.handleToggleArchive)
	s.mux.HandleFunc("POST /api/chats/mute", s.handleToggleMute)
	s.mux.HandleFunc("POST /api/chats/read", s.handleMarkRead)
	s.mux.HandleFunc("POST /api/messages/played", s.handleMarkPlayed)
	s.mux.HandleFunc("POST /api/messages/resend", s.handleResend)
	s.mux.HandleFunc("POST /api/chats/draft", s.handleSaveDraft)
	s.mux.HandleFunc("POST /api/chats/presence", s.handleSendPresence)

	// 11-17: Messages
	s.mux.HandleFunc("GET /api/messages", s.handleListMessages)
	s.mux.HandleFunc("POST /api/messages", s.handleSendMessage)
	s.mux.HandleFunc("PATCH /api/messages", s.handleEditMessage)
	s.mux.HandleFunc("DELETE /api/messages", s.handleDeleteMessage)
	s.mux.HandleFunc("POST /api/messages/reaction", s.handleToggleReaction)
	s.mux.HandleFunc("POST /api/messages/star", s.handleStarMessage)
	s.mux.HandleFunc("POST /api/messages/poll/vote", s.handleVotePoll)

	// 18-19: Search & Media
	s.mux.HandleFunc("GET /api/search", s.handleSearch)
	s.mux.HandleFunc("GET /api/media", s.handleListMedia)

	// 20-22: Backups & Exports
	s.mux.HandleFunc("GET /api/backups", s.handleListBackups)
	s.mux.HandleFunc("POST /api/backups", s.handleCreateBackup)
	s.mux.HandleFunc("POST /api/chats/export", s.handleExportChat)

	s.registerLiveRoutes()

	// 23-26: Updater (simulated until Phase 3 signed GitHub Releases hook)
	s.mux.HandleFunc("GET /api/updater", s.handleGetUpdateState)
	s.mux.HandleFunc("POST /api/updater/check", s.handleCheckForUpdates)
	s.mux.HandleFunc("POST /api/updater/download", s.handleDownloadUpdate)
	s.mux.HandleFunc("POST /api/updater/apply", s.handleApplyUpdate)
}

// --- Middleware ---

func (s *Server) withCORSAndAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := strings.TrimSpace(strings.TrimRight(r.Header.Get("Origin"), "/"))
		if origin != "" {
			if _, ok := s.allowedOrigins[origin]; ok {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept")
				w.Header().Set("Access-Control-Max-Age", "600")
			}
		}

		// Always skip auth on CORS preflight OPTIONS requests.
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}

		if s.authToken != "" && !s.isAuthorized(r) {
			writeTransportError(w, domain.NewTransportError(domain.ErrCodeUnauthorized, "missing or invalid bearer token", false))
			return
		}

		next.ServeHTTP(w, r)
	})
}

func (s *Server) isAuthorized(r *http.Request) bool {
	if s.authToken == "" {
		return true
	}
	expected := []byte(s.authToken)

	// 1. Check Authorization: Bearer <token>
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
		provided := strings.TrimSpace(auth[7:])
		if subtle.ConstantTimeCompare([]byte(provided), expected) == 1 {
			return true
		}
	}

	// 2. Allow ?token=<token> query parameter on WebSocket upgrade path.
	if r.URL.Path == "/ws" {
		if qTok := strings.TrimSpace(r.URL.Query().Get("token")); qTok != "" {
			if subtle.ConstantTimeCompare([]byte(qTok), expected) == 1 {
				return true
			}
		}
	}

	return false
}

// --- WebSocket Stream ---

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns: s.originPatterns,
	})
	if err != nil {
		return
	}

	client := &wsClient{
		conn: conn,
		send: make(chan []byte, wsClientBufSize),
	}

	s.clientsMu.Lock()
	if s.closed {
		s.clientsMu.Unlock()
		_ = conn.Close(websocket.StatusGoingAway, "server closed")
		return
	}
	s.clients[client] = struct{}{}
	s.clientsMu.Unlock()

	defer func() {
		s.clientsMu.Lock()
		if _, ok := s.clients[client]; ok {
			delete(s.clients, client)
			close(client.send)
		}
		s.clientsMu.Unlock()
		_ = conn.Close(websocket.StatusNormalClosure, "")
	}()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	// Write pump
	writeDone := make(chan struct{})
	go func() {
		defer close(writeDone)
		for {
			select {
			case <-ctx.Done():
				return
			case payload, ok := <-client.send:
				if !ok {
					return
				}
				wctx, wcancel := context.WithTimeout(ctx, wsWriteTimeout)
				err := conn.Write(wctx, websocket.MessageText, payload)
				wcancel()
				if err != nil {
					cancel()
					return
				}
			}
		}
	}()

	// Read pump drains control frames/messages until disconnect.
	for {
		if _, _, err := conn.Read(ctx); err != nil {
			cancel()
			break
		}
	}
	<-writeDone
}

func (s *Server) broadcastEvent(evt domain.TransportEvent) {
	payload, err := json.Marshal(evt)
	if err != nil {
		return
	}

	s.clientsMu.RLock()
	defer s.clientsMu.RUnlock()
	if s.closed || len(s.clients) == 0 {
		return
	}

	for c := range s.clients {
		select {
		case c.send <- payload:
		default:
			s.drop(c)
		}
	}
}

// --- HTTP Handlers ---

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	s.clientsMu.RLock()
	wsClients := len(s.clients)
	s.clientsMu.RUnlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"version":   s.mgr.AppVersion(),
		"channel":   s.mgr.Channel(),
		"accounts":  len(s.mgr.ListAccounts()),
		"wsClients": wsClients,
		"lastSeq":   s.mgr.LastSeq(),
	})
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.mgr.BootstrapSnapshot())
}

func (s *Server) handleListAccounts(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.mgr.ListAccounts())
}

func (s *Server) handleListChats(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	accountID := q.Get("accountId")
	filter := domain.ChatFilter(q.Get("filter"))
	cursor := q.Get("cursor")
	limit := parseIntQuery(q.Get("limit"), 50)

	items, nextCursor, err := s.mgr.ListChats(accountID, filter, cursor, limit)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	resp := struct {
		Items      []domain.ChatSummary `json:"items"`
		NextCursor string               `json:"nextCursor,omitempty"`
	}{
		Items:      items,
		NextCursor: nextCursor,
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleGetChat(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	accountID := q.Get("accountId")
	chatID := q.Get("chatId")
	if chatID == "" {
		writeTransportError(w, domain.NewTransportError(domain.ErrCodeValidation, "chatId is required", false))
		return
	}
	details, err := s.mgr.GetChat(accountID, chatID)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, details)
}

func (s *Server) handleTogglePin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		Pinned    *bool  `json:"pinned"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	chat, err := s.mgr.TogglePin(body.AccountID, body.ChatID, body.Pinned)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, chat)
}

func (s *Server) handleToggleArchive(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		Archived  *bool  `json:"archived"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	chat, err := s.mgr.ToggleArchive(body.AccountID, body.ChatID, body.Archived)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, chat)
}

func (s *Server) handleToggleMute(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID  string  `json:"accountId"`
		ChatID     string  `json:"chatId"`
		Muted      *bool   `json:"muted"`
		MutedUntil *string `json:"mutedUntil"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	chat, err := s.mgr.ToggleMute(body.AccountID, body.ChatID, body.Muted, body.MutedUntil)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, chat)
}

func (s *Server) handleResend(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		MessageID string `json:"messageId"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	msg, err := s.mgr.Resend(r.Context(), body.AccountID, body.ChatID, body.MessageID)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (s *Server) handleMarkPlayed(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		MessageID string `json:"messageId"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := s.mgr.MarkPlayed(body.AccountID, body.ChatID, body.MessageID); err != nil {
		writeTransportError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleMarkRead(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID     string `json:"accountId"`
		ChatID        string `json:"chatId"`
		UpToMessageID string `json:"upToMessageId"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := s.mgr.MarkRead(body.AccountID, body.ChatID, body.UpToMessageID); err != nil {
		writeTransportError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleSaveDraft(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		Text      string `json:"text"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := s.mgr.SaveDraft(body.AccountID, body.ChatID, body.Text); err != nil {
		writeTransportError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleSendPresence(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string                       `json:"accountId"`
		ChatID    string                       `json:"chatId"`
		State     domain.OutboundPresenceState `json:"state"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := s.mgr.SendPresence(r.Context(), body.AccountID, body.ChatID, body.State); err != nil {
		writeTransportError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListMessages(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	accountID := q.Get("accountId")
	chatID := q.Get("chatId")
	if chatID == "" {
		writeTransportError(w, domain.NewTransportError(domain.ErrCodeValidation, "chatId is required", false))
		return
	}
	beforeCursor := q.Get("beforeCursor")
	afterCursor := q.Get("afterCursor")
	limit := parseIntQuery(q.Get("limit"), 50)

	items, prevCursor, nextCursor, err := s.mgr.ListMessages(accountID, chatID, beforeCursor, afterCursor, limit)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	resp := struct {
		Items      []domain.MessageRecord `json:"items"`
		PrevCursor string                 `json:"prevCursor,omitempty"`
		NextCursor string                 `json:"nextCursor,omitempty"`
	}{
		Items:      items,
		PrevCursor: prevCursor,
		NextCursor: nextCursor,
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleSendMessage(w http.ResponseWriter, r *http.Request) {
	var input domain.SendMessageInput
	if !decodeJSON(w, r, &input) {
		return
	}
	msg, err := s.mgr.SendMessage(r.Context(), input)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (s *Server) handleEditMessage(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string           `json:"accountId"`
		ChatID    string           `json:"chatId"`
		MessageID string           `json:"messageId"`
		Text      string           `json:"text"`
		Mentions  []domain.Mention `json:"mentions"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	msg, err := s.mgr.EditMessage(r.Context(), body.AccountID, body.ChatID, body.MessageID, body.Text, body.Mentions)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (s *Server) handleDeleteMessage(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		MessageID string `json:"messageId"`
		Scope     string `json:"scope"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	msg, err := s.mgr.DeleteMessage(r.Context(), body.AccountID, body.ChatID, body.MessageID, body.Scope)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (s *Server) handleToggleReaction(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		MessageID string `json:"messageId"`
		Emoji     string `json:"emoji"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	msg, err := s.mgr.ToggleReaction(r.Context(), body.AccountID, body.ChatID, body.MessageID, body.Emoji)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (s *Server) handleStarMessage(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		MessageID string `json:"messageId"`
		Starred   bool   `json:"starred"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	msg, err := s.mgr.StarMessage(body.AccountID, body.ChatID, body.MessageID, body.Starred)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (s *Server) handleVotePoll(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID string `json:"accountId"`
		ChatID    string `json:"chatId"`
		MessageID string `json:"messageId"`
		OptionID  string `json:"optionId"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	msg, err := s.mgr.VotePoll(r.Context(), body.AccountID, body.ChatID, body.MessageID, body.OptionID)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	accountID := q.Get("accountId")
	query := q.Get("query")
	chatID := q.Get("chatId")
	kind := domain.MessageKind(q.Get("kind"))
	limit := parseIntQuery(q.Get("limit"), 50)

	items, tookMs, err := s.mgr.SearchMessages(accountID, query, chatID, kind, limit)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Items  []domain.SearchHit `json:"items"`
		TookMs float64            `json:"tookMs"`
	}{
		Items:  items,
		TookMs: tookMs,
	})
}

func (s *Server) handleListMedia(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	accountID := q.Get("accountId")
	chatID := q.Get("chatId")
	if chatID == "" {
		writeTransportError(w, domain.NewTransportError(domain.ErrCodeValidation, "chatId is required", false))
		return
	}
	category := q.Get("category")
	items, err := s.mgr.ListMedia(accountID, chatID, category)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Items []domain.MediaItem `json:"items"`
	}{
		Items: items,
	})
}

func (s *Server) handleListBackups(w http.ResponseWriter, r *http.Request) {
	accountID := r.URL.Query().Get("accountId")
	items, err := s.mgr.ListBackups(accountID)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateBackup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID     string `json:"accountId"`
		Encrypted     bool   `json:"encrypted"`
		IncludesMedia bool   `json:"includesMedia"`
		Passphrase    string `json:"passphrase"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	// A big one takes longer than an answer may otherwise
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	info, err := s.mgr.CreateBackup(body.AccountID, body.Encrypted, body.IncludesMedia, body.Passphrase)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleExportChat(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccountID    string `json:"accountId"`
		ChatID       string `json:"chatId"`
		Format       string `json:"format"`
		IncludeMedia bool   `json:"includeMedia"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	// A big one takes longer than an answer may otherwise
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	res, err := s.mgr.ExportChat(body.AccountID, body.ChatID, body.Format, body.IncludeMedia)
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// --- Updater Simulation (Phase 3 replaces with Ed25519 GitHub Releases hook) ---

func (s *Server) handleGetUpdateState(w http.ResponseWriter, r *http.Request) {
	s.updaterMu.Lock()
	st := s.updateState
	s.updaterMu.Unlock()
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleCheckForUpdates(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IncludeCanary bool `json:"includeCanary"`
	}
	if !decodeOptionalJSON(w, r, &body) {
		return
	}

	s.updaterMu.Lock()
	now := domain.NowISO()
	s.updateState.LastCheckedAt = now
	if body.IncludeCanary || s.updateState.Channel == domain.UpdateChannelCanary {
		info := s.demoUpdate
		s.updateState.Phase = domain.UpdatePhaseAvailable
		s.updateState.AvailableUpdate = &info
		s.updateState.TotalBytes = info.AssetSizeBytes
		s.updateState.Error = ""
		s.updaterMu.Unlock()

		s.mgr.Emit(domain.TransportEvent{
			Type:   "update.available",
			Update: &info,
		})
		writeJSON(w, http.StatusOK, info)
		return
	}

	s.updateState.Phase = domain.UpdatePhaseUpToDate
	s.updateState.AvailableUpdate = nil
	s.updateState.Error = ""
	version := s.updateState.CurrentVersion
	s.updaterMu.Unlock()

	p := 100
	zero := int64(0)
	s.mgr.Emit(domain.TransportEvent{
		Type:            "update.progress",
		Version:         version,
		Phase:           string(domain.UpdatePhaseUpToDate),
		Progress:        &p,
		BytesDownloaded: &zero,
		TotalBytes:      &zero,
	})
	writeJSON(w, http.StatusOK, nil)
}

func (s *Server) handleDownloadUpdate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Version string `json:"version"`
	}
	if !decodeOptionalJSON(w, r, &body) {
		return
	}

	s.updaterMu.Lock()
	if s.updateState.AvailableUpdate == nil {
		info := s.demoUpdate
		s.updateState.AvailableUpdate = &info
	}
	info := *s.updateState.AvailableUpdate
	s.updateState.Phase = domain.UpdatePhaseReady
	s.updateState.Progress = 100
	s.updateState.BytesDownloaded = info.AssetSizeBytes
	s.updateState.TotalBytes = info.AssetSizeBytes
	s.updateState.Error = ""
	st := s.updateState
	s.updaterMu.Unlock()

	p := 100
	dl := info.AssetSizeBytes
	total := info.AssetSizeBytes
	s.mgr.Emit(domain.TransportEvent{
		Type:            "update.progress",
		Version:         info.Version,
		Phase:           string(domain.UpdatePhaseReady),
		Progress:        &p,
		BytesDownloaded: &dl,
		TotalBytes:      &total,
	})
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleApplyUpdate(w http.ResponseWriter, r *http.Request) {
	s.updaterMu.Lock()
	if s.updateState.AvailableUpdate == nil || s.updateState.Phase != domain.UpdatePhaseReady {
		s.updaterMu.Unlock()
		writeTransportError(w, domain.NewTransportError(domain.ErrCodeConflict, "no downloaded update is ready to apply", false))
		return
	}
	info := *s.updateState.AvailableUpdate
	s.updateState.CurrentVersion = info.Version
	s.updateState.Phase = domain.UpdatePhaseUpToDate
	s.updateState.AvailableUpdate = nil
	s.updateState.Progress = 100
	s.updateState.BytesDownloaded = info.AssetSizeBytes
	s.updateState.TotalBytes = info.AssetSizeBytes
	st := s.updateState
	s.updaterMu.Unlock()

	p := 100
	dl := info.AssetSizeBytes
	total := info.AssetSizeBytes
	s.mgr.Emit(domain.TransportEvent{
		Type:            "update.progress",
		Version:         info.Version,
		Phase:           string(domain.UpdatePhaseUpToDate),
		Progress:        &p,
		BytesDownloaded: &dl,
		TotalBytes:      &total,
	})
	writeJSON(w, http.StatusOK, st)
}

func buildSimulatedUpdate() domain.UpdateInfo {
	return domain.UpdateInfo{
		Version:            "0.2.0-canary.4",
		Channel:            domain.UpdateChannelCanary,
		Tag:                "v0.2.0-canary.4",
		PublishedAt:        "2026-12-20T12:00:00Z",
		MinUpdaterVersion:  "0.1.0",
		NotesMarkdown:      "### Highlights in v0.2.0-canary.4\n- Simulated preview update until Phase 3 Ed25519 GitHub Releases updater is wired.",
		AssetFile:          "Lanner-0.2.0-canary.4-linux-amd64.AppImage",
		AssetSizeBytes:     15_728_640,
		AssetSHA256:        "a3f84d91e205b7c64d89e1f03b7a2c65e9140d8f2a6c7b1e39f40a2d8c5e17b4",
		SignatureKeyID:     "lanner-ed25519-2026",
		SignatureAlgorithm: "Ed25519",
		SignatureVerified:  true,
		Assets: []domain.UpdatePlatformAsset{
			{
				File:      "Lanner-0.2.0-canary.4-windows-amd64-setup.exe",
				OS:        "windows",
				Arch:      "amd64",
				Kind:      "nsis",
				SizeBytes: 14_924_800,
				SHA256:    "5e9c1b28f073a4d62e819c4b07f3a1d28e54c6b90a1f73d28e4c9a05b6f12d38",
			},
			{
				File:      "Lanner-0.2.0-canary.4-macos-arm64.dmg",
				OS:        "macos",
				Arch:      "arm64",
				Kind:      "dmg",
				SizeBytes: 16_384_000,
				SHA256:    "91a4f7c2d08e3b561a94e2c7f803d5b61a2e4c9f708b3d51a6e9c2f4b807d31e",
			},
			{
				File:      "Lanner-0.2.0-canary.4-linux-amd64.AppImage",
				OS:        "linux",
				Arch:      "amd64",
				Kind:      "appimage",
				SizeBytes: 15_728_640,
				SHA256:    "a3f84d91e205b7c64d89e1f03b7a2c65e9140d8f2a6c7b1e39f40a2d8c5e17b4",
			},
			{
				File:      "Lanner-0.2.0-canary.4-linux-amd64.deb",
				OS:        "linux",
				Arch:      "amd64",
				Kind:      "deb",
				SizeBytes: 14_112_768,
				SHA256:    "7c2e8a4f1b90d635e28f4a7c1b90d635e28f4a7c1b90d635e28f4a7c1b90d635",
			},
		},
	}
}

// --- JSON & Error helpers ---

func decodeOptionalJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	if r.Body == nil {
		return true
	}
	defer r.Body.Close()
	limited := io.LimitReader(r.Body, maxJSONBodyBytes)
	dec := json.NewDecoder(limited)
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return true
		}
		writeTransportError(w, domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("invalid JSON body: %v", err), false))
		return false
	}
	return true
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	if r.Body == nil {
		writeTransportError(w, domain.NewTransportError(domain.ErrCodeValidation, "request body is required", false))
		return false
	}
	defer r.Body.Close()
	limited := io.LimitReader(r.Body, maxJSONBodyBytes)
	dec := json.NewDecoder(limited)
	if err := dec.Decode(dst); err != nil {
		writeTransportError(w, domain.NewTransportError(domain.ErrCodeValidation, fmt.Sprintf("invalid JSON body: %v", err), false))
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeTransportError(w http.ResponseWriter, err error) {
	var te *domain.TransportError
	if !errors.As(err, &te) {
		te = domain.NewTransportError(domain.ErrCodeInternal, err.Error(), false)
	}
	writeJSON(w, errorCodeToHTTPStatus(te.Code), map[string]any{
		"error": te,
	})
}

func errorCodeToHTTPStatus(code domain.TransportErrorCode) int {
	switch code {
	case domain.ErrCodeValidation:
		return http.StatusBadRequest
	case domain.ErrCodeUnauthorized:
		return http.StatusUnauthorized
	case domain.ErrCodeNotFound:
		return http.StatusNotFound
	case domain.ErrCodeConflict:
		return http.StatusConflict
	case domain.ErrCodeTimeout:
		return http.StatusGatewayTimeout
	case domain.ErrCodeRateLimited:
		return http.StatusTooManyRequests
	case domain.ErrCodeDisconnected:
		return http.StatusServiceUnavailable
	default:
		return http.StatusInternalServerError
	}
}

func parseIntQuery(raw string, fallback int) int {
	if raw == "" {
		return fallback
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}
