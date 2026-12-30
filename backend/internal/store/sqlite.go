package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/sqlite"
	"github.com/omar-ezeldin/lanner/backend/internal/text"
)

const currentSchemaVersion = 4

var (
	// ErrInvalidAccountID indicates an empty or unsafe account ID.
	ErrInvalidAccountID = errors.New("store: invalid account id")
	// ErrNotFound indicates the requested chat or message was not found.
	ErrNotFound = errors.New("store: not found")
	// ErrValidation indicates invalid caller input.
	ErrValidation = errors.New("store: validation error")

	safeAccountIDRegex = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
	urlExtractRegex    = regexp.MustCompile(`(?i)https?://[^\s<>)"']+`)
)

// AccountStore manages an isolated per-account SQLite WAL + FTS5 database at
// <rootDir>/accounts/<accountId>/messages.db.
type AccountStore struct {
	accountID  string
	accountDir string
	dbPath     string
	db         *sql.DB
	writeMu    sync.Mutex

	historyMu sync.Mutex
	oldest    map[string]string // chat -> how far back its history has come since the start
}

// Open opens (and migrates if needed) the per-account SQLite database in WAL mode.
func Open(rootDir, accountID string) (*AccountStore, error) {
	if !safeAccountIDRegex.MatchString(accountID) || strings.Contains(accountID, "..") {
		return nil, fmt.Errorf("%w: %q", ErrInvalidAccountID, accountID)
	}
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return nil, fmt.Errorf("store: resolve rootDir: %w", err)
	}
	accountDir := filepath.Join(absRoot, "accounts", accountID)
	rel, err := filepath.Rel(absRoot, accountDir)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return nil, fmt.Errorf("%w: path escape for %q", ErrInvalidAccountID, accountID)
	}
	if err := os.MkdirAll(accountDir, 0o700); err != nil {
		return nil, fmt.Errorf("store: mkdir %s: %w", accountDir, err)
	}

	dbPath := filepath.Join(accountDir, "messages.db")
	db, err := sqlite.OpenSafe(dbPath)
	if err != nil {
		return nil, fmt.Errorf("store: open sqlite: %w", err)
	}
	// WAL permits concurrent readers alongside serialized writes via writeMu.
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(4)

	s := &AccountStore{
		accountID:  accountID,
		accountDir: accountDir,
		dbPath:     dbPath,
		db:         db,
	}

	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}

	return s, nil
}

// AccountID returns the owning account ID.
func (s *AccountStore) AccountID() string { return s.accountID }

// AccountDir returns the absolute path to accounts/<accountId>.
func (s *AccountStore) AccountDir() string { return s.accountDir }

// DBPath returns the absolute path to messages.db.
func (s *AccountStore) DBPath() string { return s.dbPath }

// Close cleanly closes the underlying SQLite connection pool.
func (s *AccountStore) Close() error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.db == nil {
		return nil
	}
	// It stays set: a message still on its way then gets an error instead of a crash
	return s.db.Close()
}

// laterIndexes came later. An older Lanner isn't hurt by them, so they are no new version.
const laterIndexes = "CREATE INDEX IF NOT EXISTS idx_reactions_time ON message_reactions (updated_at);" +
	"CREATE INDEX IF NOT EXISTS idx_participants_person ON chat_participants (id);" +
	// Read here, and the sender doesn't know yet
	"CREATE TABLE IF NOT EXISTS unsent_reads (message_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_jid TEXT NOT NULL, at INTEGER NOT NULL);" +
	"CREATE INDEX IF NOT EXISTS idx_messages_file ON messages (media_sha256) WHERE media_sha256 IS NOT NULL;" +
	// Files whose message was deleted, until they are off the disk
	"CREATE TABLE IF NOT EXISTS leaving_files (sha256 TEXT PRIMARY KEY);" +
	// When a pinned message is let go again. One without an end isn't in here
	"CREATE TABLE IF NOT EXISTS pins (message_id TEXT PRIMARY KEY, until TEXT NOT NULL);" +
	// Sharper copies of a photo or video that aren't in their message yet
	"CREATE TABLE IF NOT EXISTS copies (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, copy TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0);" +
	"CREATE INDEX IF NOT EXISTS idx_copies_message ON copies (message_id);" +
	// Where the small file of a photo is, until the sharp one is here
	"CREATE TABLE IF NOT EXISTS small_files (message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, media TEXT NOT NULL, raw BLOB NOT NULL);"

func (s *AccountStore) migrate() error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	var version int
	if err := s.db.QueryRow("PRAGMA user_version;").Scan(&version); err != nil {
		return fmt.Errorf("store: read user_version: %w", err)
	}
	if version >= currentSchemaVersion {
		_, err := s.db.Exec(laterIndexes + schemaStatus + schemaChannels)
		return err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: begin migration tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if version < 1 {
		const schemaV1 = `
CREATE TABLE IF NOT EXISTS chats (
	id               TEXT PRIMARY KEY,
	account_id       TEXT NOT NULL,
	title            TEXT NOT NULL,
	subtitle         TEXT NOT NULL DEFAULT '',
	is_group         INTEGER NOT NULL DEFAULT 0,
	is_self_chat     INTEGER NOT NULL DEFAULT 0,
	avatar_color     TEXT NOT NULL DEFAULT '',
	avatar_url       TEXT NOT NULL DEFAULT '',
	avatar_sha256    TEXT,
	unread_count     INTEGER NOT NULL DEFAULT 0,
	is_pinned        INTEGER NOT NULL DEFAULT 0,
	is_archived      INTEGER NOT NULL DEFAULT 0,
	is_muted         INTEGER NOT NULL DEFAULT 0,
	muted_until      TEXT,
	last_message_id  TEXT,
	last_activity_at TEXT NOT NULL,
	draft_text       TEXT NOT NULL DEFAULT '',
	presence         TEXT NOT NULL DEFAULT '',
	last_seen_at     TEXT NOT NULL DEFAULT '',
	description      TEXT NOT NULL DEFAULT '',
	phone_number     TEXT NOT NULL DEFAULT '',
	created_at       TEXT NOT NULL,
	updated_at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chats_activity
	ON chats (is_archived, is_pinned DESC, last_activity_at DESC, id ASC);

CREATE TABLE IF NOT EXISTS chat_participants (
	chat_id      TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	id           TEXT NOT NULL,
	display_name TEXT NOT NULL,
	phone_number TEXT NOT NULL DEFAULT '',
	avatar_color TEXT NOT NULL DEFAULT '',
	avatar_url   TEXT NOT NULL DEFAULT '',
	role         TEXT NOT NULL DEFAULT 'member',
	PRIMARY KEY (chat_id, id)
);

CREATE TABLE IF NOT EXISTS messages (
	id              TEXT PRIMARY KEY,
	chat_id         TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	account_id      TEXT NOT NULL,
	sender_id       TEXT NOT NULL,
	sender_name     TEXT NOT NULL DEFAULT '',
	sender_color    TEXT NOT NULL DEFAULT '',
	from_me         INTEGER NOT NULL DEFAULT 0,
	kind            TEXT NOT NULL DEFAULT 'text',
	body            TEXT NOT NULL DEFAULT '',
	search_body     TEXT NOT NULL DEFAULT '',
	dir             TEXT NOT NULL DEFAULT 'ltr',
	status          TEXT NOT NULL DEFAULT 'sent',
	reply_to_id     TEXT,
	media_sha256    TEXT,
	media_json      TEXT,
	voice_note_json TEXT,
	is_starred      INTEGER NOT NULL DEFAULT 0,
	edited_at       TEXT,
	deleted_scope   TEXT,
	created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_time
	ON messages (chat_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_starred
	ON messages (is_starred, created_at DESC)
	WHERE is_starred = 1;

CREATE TABLE IF NOT EXISTS message_reactions (
	message_id  TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
	sender_id   TEXT NOT NULL,
	emoji       TEXT NOT NULL,
	sender_name TEXT NOT NULL DEFAULT '',
	from_me     INTEGER NOT NULL DEFAULT 0,
	updated_at  TEXT NOT NULL,
	PRIMARY KEY (message_id, sender_id, emoji)
);

CREATE TABLE IF NOT EXISTS message_polls (
	message_id   TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
	question     TEXT NOT NULL,
	multi_select INTEGER NOT NULL DEFAULT 0,
	options_json TEXT NOT NULL,
	total_votes  INTEGER NOT NULL DEFAULT 0,
	updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media_assets (
	sha256      TEXT PRIMARY KEY,
	mime_type   TEXT NOT NULL,
	file_name   TEXT,
	size_bytes  INTEGER NOT NULL,
	width       INTEGER,
	height      INTEGER,
	duration_ms INTEGER,
	thumb_ready INTEGER NOT NULL DEFAULT 0,
	created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backups (
	id             TEXT PRIMARY KEY,
	account_id     TEXT NOT NULL,
	account_name   TEXT NOT NULL,
	file_path      TEXT NOT NULL,
	size_bytes     INTEGER NOT NULL,
	message_count  INTEGER NOT NULL,
	media_count    INTEGER NOT NULL,
	chat_count     INTEGER NOT NULL,
	encrypted      INTEGER NOT NULL DEFAULT 0,
	includes_media INTEGER NOT NULL DEFAULT 0,
	sha256         TEXT NOT NULL,
	created_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backups_created
	ON backups (created_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
	search_body,
	sender_name,
	content='messages',
	content_rowid='rowid',
	tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
	INSERT INTO messages_fts(rowid, search_body, sender_name)
	VALUES (new.rowid, new.search_body, new.sender_name);
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
	INSERT INTO messages_fts(messages_fts, rowid, search_body, sender_name)
	VALUES ('delete', old.rowid, old.search_body, old.sender_name);
END;

CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF search_body, sender_name ON messages BEGIN
	INSERT INTO messages_fts(messages_fts, rowid, search_body, sender_name)
	VALUES ('delete', old.rowid, old.search_body, old.sender_name);
	INSERT INTO messages_fts(rowid, search_body, sender_name)
	VALUES (new.rowid, new.search_body, new.sender_name);
END;
`
		if _, err := tx.Exec(schemaV1); err != nil {
			return fmt.Errorf("store: apply schema v1: %w", err)
		}
	}
	if version < 2 {
		if _, err := tx.Exec(schemaV2); err != nil {
			return fmt.Errorf("store: apply schema v2: %w", err)
		}
	}
	if version == 2 {
		// Up to canary 14 a chat without a word came into the list, dated now, when its number became known
		if _, err := tx.Exec(`UPDATE chats SET is_new = 1 WHERE is_group = 0 AND is_self_chat = 0 AND last_message_id IS NULL
			AND last_activity_at = created_at AND is_pinned = 0 AND is_archived = 0 AND draft_text = '';`); err != nil {
			return fmt.Errorf("store: put empty chats away: %w", err)
		}
	}
	if version < 4 {
		// Up to canary 48 a video note was kept as any other video. They are square, short and have no text
		if _, err := tx.Exec(`UPDATE messages SET media_json = json_set(media_json, '$.round', json('true'))
			WHERE kind = 'video' AND body = '' AND media_json IS NOT NULL
			AND json_extract(media_json, '$.width') = json_extract(media_json, '$.height')
			AND json_extract(media_json, '$.width') > 0
			AND COALESCE(json_extract(media_json, '$.caption'), '') = ''
			AND json_extract(media_json, '$.durationMs') BETWEEN 1 AND 60000
			AND COALESCE(json_extract(media_json, '$.gif'), 0) = 0;`); err != nil {
			return fmt.Errorf("store: find the video notes: %w", err)
		}
	}
	if _, err := tx.Exec(laterIndexes + schemaStatus + schemaChannels); err != nil {
		return err
	}
	if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d;", currentSchemaVersion)); err != nil {
		return fmt.Errorf("store: set user_version: %w", err)
	}

	return tx.Commit()
}

// CheckpointWAL flushes all WAL frames back into messages.db and truncates the WAL file.
func (s *AccountStore) CheckpointWAL() error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.db == nil {
		return errors.New("store: database closed")
	}
	var busy, logFrames, checkpointed int
	if err := s.db.QueryRow("PRAGMA wal_checkpoint(TRUNCATE);").Scan(&busy, &logFrames, &checkpointed); err != nil {
		return fmt.Errorf("store: wal_checkpoint(TRUNCATE): %w", err)
	}
	if busy != 0 {
		return fmt.Errorf("store: wal_checkpoint(TRUNCATE) blocked (busy=%d, log=%d, checkpointed=%d)", busy, logFrames, checkpointed)
	}
	return nil
}

// SnapshotInto creates an atomic, consistent point-in-time snapshot of messages.db
// at destPath using SQLite's VACUUM INTO command.
func (s *AccountStore) SnapshotInto(destPath string) error {
	if strings.TrimSpace(destPath) == "" {
		return fmt.Errorf("%w: empty snapshot destination", ErrValidation)
	}
	absDest, err := filepath.Abs(destPath)
	if err != nil {
		return fmt.Errorf("store: resolve snapshot path: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(absDest), 0o700); err != nil {
		return fmt.Errorf("store: mkdir snapshot dir: %w", err)
	}
	// VACUUM INTO requires the target file not to exist.
	if err := os.Remove(absDest); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("store: remove existing snapshot target: %w", err)
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.db == nil {
		return errors.New("store: database closed")
	}
	if _, err := s.db.Exec("VACUUM INTO ?;", absDest); err != nil {
		return fmt.Errorf("store: VACUUM INTO %s: %w", absDest, err)
	}
	return os.Chmod(absDest, 0o600)
}

// OptimizeFTS merges FTS5 index segments for optimal read latency.
func (s *AccountStore) OptimizeFTS() error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err := s.db.Exec("INSERT INTO messages_fts(messages_fts) VALUES('optimize');")
	return err
}

// Stats returns counts of chats, non-deleted messages, and media-bearing messages.
func (s *AccountStore) Stats() (chatCount, messageCount, mediaCount int, err error) {
	if err = s.db.QueryRow("SELECT COUNT(*) FROM chats;").Scan(&chatCount); err != nil {
		return
	}
	if err = s.db.QueryRow("SELECT COUNT(*) FROM messages WHERE deleted_scope IS NULL;").Scan(&messageCount); err != nil {
		return
	}
	if err = s.db.QueryRow("SELECT COUNT(*) FROM messages WHERE deleted_scope IS NULL AND (media_json IS NOT NULL OR voice_note_json IS NOT NULL);").Scan(&mediaCount); err != nil {
		return
	}
	return
}

// --- Chats ---

// UpsertChat inserts or updates a chat summary row.
func (s *AccountStore) UpsertChat(chat domain.ChatSummary) error {
	if strings.TrimSpace(chat.ID) == "" || strings.TrimSpace(chat.Title) == "" {
		return fmt.Errorf("%w: chat id and title are required", ErrValidation)
	}
	now := nowISO()
	lastActivity := normalizeTimestamp(chat.LastActivityAt)
	if lastActivity == "" {
		lastActivity = now
	}
	lastSeenAt := normalizeTimestamp(chat.LastSeenAt)
	var lastMsgID sql.NullString
	if chat.LastMessage != nil && chat.LastMessage.ID != "" {
		lastMsgID = sql.NullString{String: chat.LastMessage.ID, Valid: true}
	}
	var mutedUntil sql.NullString
	if chat.MutedUntil != nil && *chat.MutedUntil != "" {
		mutedUntil = sql.NullString{String: *chat.MutedUntil, Valid: true}
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err := s.db.Exec(`
INSERT INTO chats (
	id, account_id, title, subtitle, is_group, is_self_chat,
	avatar_color, avatar_url, unread_count, is_pinned, is_archived,
	is_muted, muted_until, last_message_id, last_activity_at,
	draft_text, presence, last_seen_at, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
	title            = excluded.title,
	subtitle         = excluded.subtitle,
	is_group         = excluded.is_group,
	is_self_chat     = excluded.is_self_chat,
	avatar_color     = excluded.avatar_color,
	avatar_url       = excluded.avatar_url,
	unread_count     = excluded.unread_count,
	is_pinned        = excluded.is_pinned,
	is_archived      = excluded.is_archived,
	is_muted         = excluded.is_muted,
	muted_until      = excluded.muted_until,
	last_message_id  = COALESCE(excluded.last_message_id, chats.last_message_id),
	last_activity_at = excluded.last_activity_at,
	draft_text       = excluded.draft_text,
	presence         = excluded.presence,
	last_seen_at     = excluded.last_seen_at,
	updated_at       = excluded.updated_at;`,
		chat.ID, s.accountID, chat.Title, chat.Subtitle,
		boolToInt(chat.IsGroup), boolToInt(chat.IsSelfChat),
		chat.AvatarColor, chat.AvatarURL, chat.UnreadCount,
		boolToInt(chat.IsPinned), boolToInt(chat.IsArchived),
		boolToInt(chat.IsMuted), mutedUntil, lastMsgID, lastActivity,
		chat.DraftText, string(chat.Presence), lastSeenAt, now, now,
	)
	return err
}

// UpsertChatDetails inserts or updates a chat including description, phone number, and participants.
func (s *AccountStore) UpsertChatDetails(details domain.ChatDetails) error {
	if err := s.UpsertChat(details.ChatSummary); err != nil {
		return err
	}
	createdAt := normalizeTimestamp(details.CreatedAt)
	if createdAt == "" {
		createdAt = nowISO()
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`
UPDATE chats
SET description = ?, phone_number = ?, created_at = ?, updated_at = ?
WHERE id = ?;`,
		details.Description, details.PhoneNumber, createdAt, nowISO(), details.ID,
	); err != nil {
		return err
	}

	if details.Participants != nil {
		if _, err := tx.Exec("DELETE FROM chat_participants WHERE chat_id = ?;", details.ID); err != nil {
			return err
		}
		stmt, err := tx.Prepare(`
INSERT INTO chat_participants (chat_id, id, display_name, phone_number, avatar_color, avatar_url, role)
VALUES (?, ?, ?, ?, ?, ?, ?);`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		for _, p := range details.Participants {
			role := p.Role
			if role == "" {
				role = "member"
			}
			if _, err := stmt.Exec(details.ID, p.ID, p.DisplayName, p.PhoneNumber, p.AvatarColor, p.AvatarURL, role); err != nil {
				return err
			}
		}
	}

	return tx.Commit()
}

// UpsertParticipants replaces participants for a chat.
func (s *AccountStore) UpsertParticipants(chatID string, participants []domain.ChatParticipant) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec("DELETE FROM chat_participants WHERE chat_id = ?;", chatID); err != nil {
		return err
	}
	stmt, err := tx.Prepare(`
INSERT INTO chat_participants (chat_id, id, display_name, phone_number, avatar_color, avatar_url, role)
VALUES (?, ?, ?, ?, ?, ?, ?);`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, p := range participants {
		role := p.Role
		if role == "" {
			role = "member"
		}
		if _, err := stmt.Exec(chatID, p.ID, p.DisplayName, p.PhoneNumber, p.AvatarColor, p.AvatarURL, role); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// GetChat loads full chat details, participants, starredCount, mediaCount, and lastMessage.
func (s *AccountStore) GetChat(chatID string) (domain.ChatDetails, error) {
	var d domain.ChatDetails
	var isGroup, isSelf, isPinned, isArchived, isMuted int
	var mutedUntil, lastMsgID sql.NullString
	var presence, extra string

	err := s.db.QueryRow(`
SELECT id, account_id, title, subtitle, is_group, is_self_chat,
	avatar_color, avatar_url, unread_count, is_pinned, is_archived,
	is_muted, muted_until, last_message_id, last_activity_at,
	draft_text, presence, last_seen_at, description, phone_number, created_at, extra, is_new
FROM chats WHERE id = ?;`, chatID).Scan(
		&d.ID, &d.AccountID, &d.Title, &d.Subtitle, &isGroup, &isSelf,
		&d.AvatarColor, &d.AvatarURL, &d.UnreadCount, &isPinned, &isArchived,
		&isMuted, &mutedUntil, &lastMsgID, &d.LastActivityAt,
		&d.DraftText, &presence, &d.LastSeenAt, &d.Description, &d.PhoneNumber, &d.CreatedAt, &extra, &d.IsNew,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return domain.ChatDetails{}, ErrNotFound
		}
		return domain.ChatDetails{}, err
	}

	readExtra(extra, &d.ChatExtra)
	d.IsGroup = isGroup == 1
	d.IsSelfChat = isSelf == 1
	d.IsOfficial = d.ID == domain.OfficialID
	d.IsPinned = isPinned == 1
	d.IsArchived = isArchived == 1
	d.IsMuted = isMuted == 1 && !past(mutedUntil.String)
	if mutedUntil.Valid && d.IsMuted {
		val := mutedUntil.String
		d.MutedUntil = &val
	}
	d.Presence = domain.PresenceState(presence)

	if lastMsgID.Valid && lastMsgID.String != "" {
		if msg, msgErr := s.GetMessage(lastMsgID.String); msgErr == nil {
			d.LastMessage = &msg
			d.LastReaction = s.lastReaction(d.ID, msg.CreatedAt)
		}
	}

	// Load participants.
	rows, err := s.db.Query(`
SELECT id, display_name, phone_number, avatar_color, avatar_url, role
FROM chat_participants WHERE chat_id = ? ORDER BY role ASC, display_name ASC;`, chatID)
	if err != nil {
		return domain.ChatDetails{}, err
	}
	defer rows.Close()
	d.Participants = []domain.ChatParticipant{}
	for rows.Next() {
		var p domain.ChatParticipant
		if err := rows.Scan(&p.ID, &p.DisplayName, &p.PhoneNumber, &p.AvatarColor, &p.AvatarURL, &p.Role); err != nil {
			return domain.ChatDetails{}, err
		}
		d.Participants = append(d.Participants, p)
	}
	if err := rows.Err(); err != nil {
		return domain.ChatDetails{}, err
	}

	if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE chat_id = ? AND is_starred = 1 AND deleted_scope IS NULL;`, chatID).Scan(&d.StarredCount); err != nil {
		return domain.ChatDetails{}, fmt.Errorf("store: count starred messages: %w", err)
	}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE chat_id = ? AND deleted_scope IS NULL AND (media_json IS NOT NULL OR voice_note_json IS NOT NULL);`, chatID).Scan(&d.MediaCount); err != nil {
		return domain.ChatDetails{}, fmt.Errorf("store: count media messages: %w", err)
	}

	return d, nil
}

// ListChats returns filtered chats ordered by pinned DESC, last_activity_at DESC, id ASC.
func (s *AccountStore) ListChats(filter domain.ChatFilter, cursor string, limit int) ([]domain.ChatSummary, string, error) {
	if limit <= 0 {
		limit = 50
	}
	if limit > 500 {
		limit = 500
	}

	var conds []string
	var args []any

	switch filter {
	case "", domain.ChatFilterAll:
		conds = append(conds, "is_archived = 0")
	case domain.ChatFilterUnread:
		conds = append(conds, "is_archived = 0 AND (unread_count > 0 OR json_extract(extra, '$.markedUnread') = 1)")
	case domain.ChatFilterGroups:
		conds = append(conds, "is_archived = 0 AND is_group = 1")
	case domain.ChatFilterPinned:
		conds = append(conds, "is_archived = 0 AND is_pinned = 1")
	case domain.ChatFilterArchived:
		conds = append(conds, "is_archived = 1")
	case domain.ChatFilterFavorites:
		conds = append(conds, "is_archived = 0 AND json_extract(extra, '$.isFavorite') = 1")
	default:
		if label, ok := strings.CutPrefix(string(filter), domain.ChatFilterLabel); ok {
			conds = append(conds, "is_archived = 0 AND EXISTS (SELECT 1 FROM json_each(extra, '$.labels') WHERE value = ?)")
			args = append(args, label)
			break
		}
		return nil, "", fmt.Errorf("%w: unsupported chat filter %q", ErrValidation, filter)
	}

	if cursor != "" {
		cPinned, cTime, cID, err := decodeChatCursor(cursor)
		if err != nil {
			return nil, "", fmt.Errorf("%w: invalid chat cursor", ErrValidation)
		}
		conds = append(conds, `(is_pinned < ? OR (is_pinned = ? AND last_activity_at < ?) OR (is_pinned = ? AND last_activity_at = ? AND id > ?))`)
		args = append(args, cPinned, cPinned, cTime, cPinned, cTime, cID)
	}

	query := fmt.Sprintf(`
SELECT id, account_id, title, subtitle, is_group, is_self_chat,
	avatar_color, avatar_url, unread_count, is_pinned, is_archived,
	is_muted, muted_until, last_message_id, last_activity_at,
	draft_text, presence, last_seen_at, extra
FROM chats
WHERE is_new = 0 AND %s
ORDER BY is_pinned DESC, last_activity_at DESC, id ASC
LIMIT ?;`, strings.Join(conds, " AND "))
	args = append(args, limit+1)

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()

	items := make([]domain.ChatSummary, 0)
	var lastMsgIDs []string
	for rows.Next() {
		var c domain.ChatSummary
		var isGroup, isSelf, isPinned, isArchived, isMuted int
		var mutedUntil, lastMsgID sql.NullString
		var presence, extra string
		if err := rows.Scan(
			&c.ID, &c.AccountID, &c.Title, &c.Subtitle, &isGroup, &isSelf,
			&c.AvatarColor, &c.AvatarURL, &c.UnreadCount, &isPinned, &isArchived,
			&isMuted, &mutedUntil, &lastMsgID, &c.LastActivityAt,
			&c.DraftText, &presence, &c.LastSeenAt, &extra,
		); err != nil {
			return nil, "", err
		}
		readExtra(extra, &c.ChatExtra)
		c.IsGroup = isGroup == 1
		c.IsSelfChat = isSelf == 1
		c.IsOfficial = c.ID == domain.OfficialID
		c.IsPinned = isPinned == 1
		c.IsArchived = isArchived == 1
		c.IsMuted = isMuted == 1 && !past(mutedUntil.String)
		if mutedUntil.Valid && c.IsMuted {
			val := mutedUntil.String
			c.MutedUntil = &val
		}
		c.Presence = domain.PresenceState(presence)
		items = append(items, c)
		lastMsgIDs = append(lastMsgIDs, lastMsgID.String)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}

	var nextCursor string
	if len(items) > limit {
		items = items[:limit]
		lastMsgIDs = lastMsgIDs[:limit]
		last := items[limit-1]
		nextCursor = encodeChatCursor(boolToInt(last.IsPinned), last.LastActivityAt, last.ID)
	}

	if err := s.addLast(items, lastMsgIDs); err != nil {
		return nil, "", err
	}
	return items, nextCursor, nil
}

// addLast gives every chat its last message and what was reacted since, with one question
// for all of them: the list has hundreds, and it is what a start waits for.
func (s *AccountStore) addLast(items []domain.ChatSummary, lastMsgIDs []string) error {
	last, err := s.messagesByID(lastMsgIDs)
	if err != nil {
		return err
	}
	rows, err := s.db.Query(`SELECT m.chat_id, r.message_id, r.emoji, r.sender_name, r.from_me, MAX(r.updated_at)
FROM message_reactions r CROSS JOIN messages m ON m.id = r.message_id
CROSS JOIN chats c ON c.id = m.chat_id CROSS JOIN messages l ON l.id = c.last_message_id
WHERE r.updated_at > l.created_at AND m.deleted_scope IS NULL AND (m.from_me = 1 OR r.from_me = 1)
GROUP BY m.chat_id;`)
	if err != nil {
		return err
	}
	defer rows.Close()
	reactions, about := map[string]*domain.LastReaction{}, map[string]string{}
	var ids []string
	for rows.Next() {
		var chat, id, at string
		var r domain.LastReaction
		if err := rows.Scan(&chat, &id, &r.Emoji, &r.SenderName, &r.FromMe, &at); err != nil {
			return err
		}
		reactions[chat], about[chat] = &r, id
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	reacted, err := s.messagesByID(ids)
	if err != nil {
		return err
	}
	for i := range items {
		if msg, ok := last[lastMsgIDs[i]]; ok {
			items[i].LastMessage = &msg
		}
		if msg, ok := reacted[about[items[i].ID]]; ok && items[i].LastMessage != nil {
			r := reactions[items[i].ID]
			r.Message = msg
			items[i].LastReaction = r
		}
	}
	return nil
}

func (s *AccountStore) messagesByID(ids []string) (map[string]domain.MessageRecord, error) {
	found := make(map[string]domain.MessageRecord, len(ids))
	if len(ids) == 0 {
		return found, nil
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	rows, err := s.db.Query(`
SELECT id, chat_id, account_id, sender_id, sender_name, sender_color,
	from_me, kind, body, dir, status, reply_to_id,
	media_json, voice_note_json, is_starred, edited_at, deleted_scope, created_at, extra, sender_jid
FROM messages WHERE id IN (?`+strings.Repeat(",?", len(ids)-1)+`);`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var msgs []domain.MessageRecord
	for rows.Next() {
		msg, err := scanMessageRow(rows)
		if err != nil {
			return nil, err
		}
		msgs = append(msgs, msg)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := s.hydrateMessages(msgs); err != nil {
		return nil, err
	}
	for _, msg := range msgs {
		found[msg.ID] = msg
	}
	return found, nil
}

// lastReaction is the newest reaction in a chat since its last message, if it is about you.
func (s *AccountStore) lastReaction(chatID, since string) *domain.LastReaction {
	var id string
	var r domain.LastReaction
	err := s.db.QueryRow(`SELECT r.message_id, r.emoji, r.sender_name, r.from_me
FROM message_reactions r CROSS JOIN messages m ON m.id = r.message_id
WHERE r.updated_at > ? AND m.chat_id = ? AND m.deleted_scope IS NULL AND (m.from_me = 1 OR r.from_me = 1)
ORDER BY r.updated_at DESC LIMIT 1;`, since, chatID).Scan(&id, &r.Emoji, &r.SenderName, &r.FromMe)
	if err != nil {
		return nil
	}
	if r.Message, err = s.GetMessage(id); err != nil {
		return nil
	}
	return &r
}

// SetChatPin sets or toggles the pinned state of a chat.
func (s *AccountStore) SetChatPin(chatID string, pinned *bool) (domain.ChatSummary, error) {
	s.writeMu.Lock()
	var current int
	if err := s.db.QueryRow("SELECT is_pinned FROM chats WHERE id = ?;", chatID).Scan(&current); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.ChatSummary{}, ErrNotFound
		}
		return domain.ChatSummary{}, err
	}
	target := current == 0
	if pinned != nil {
		target = *pinned
	}
	_, err := s.db.Exec("UPDATE chats SET is_pinned = ?, updated_at = ? WHERE id = ?;", boolToInt(target), nowISO(), chatID)
	s.writeMu.Unlock()
	if err != nil {
		return domain.ChatSummary{}, err
	}
	details, err := s.GetChat(chatID)
	return details.ChatSummary, err
}

// SetChatArchive sets or toggles the archived state of a chat (unpinning when archived).
func (s *AccountStore) SetChatArchive(chatID string, archived *bool) (domain.ChatSummary, error) {
	s.writeMu.Lock()
	var current int
	if err := s.db.QueryRow("SELECT is_archived FROM chats WHERE id = ?;", chatID).Scan(&current); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.ChatSummary{}, ErrNotFound
		}
		return domain.ChatSummary{}, err
	}
	target := current == 0
	if archived != nil {
		target = *archived
	}
	var err error
	if target {
		_, err = s.db.Exec("UPDATE chats SET is_archived = 1, is_pinned = 0, updated_at = ? WHERE id = ?;", nowISO(), chatID)
	} else {
		_, err = s.db.Exec("UPDATE chats SET is_archived = 0, updated_at = ? WHERE id = ?;", nowISO(), chatID)
	}
	s.writeMu.Unlock()
	if err != nil {
		return domain.ChatSummary{}, err
	}
	details, err := s.GetChat(chatID)
	return details.ChatSummary, err
}

// past says whether the end of a mute is over; without an end it never is.
func past(until string) bool {
	at, err := time.Parse(time.RFC3339, until)
	return err == nil && !at.After(time.Now())
}

// EndMutes takes the mutes away whose time is over, and says in which chats.
func (s *AccountStore) EndMutes() ([]string, error) {
	rows, err := s.db.Query("SELECT id, muted_until FROM chats WHERE is_muted = 1 AND muted_until IS NOT NULL;")
	if err != nil {
		return nil, err
	}
	var over []string
	for rows.Next() {
		var id, until string
		if err := rows.Scan(&id, &until); err != nil {
			rows.Close()
			return nil, err
		}
		if past(until) {
			over = append(over, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(over) == 0 {
		return nil, err
	}
	return over, s.write(func(tx *sql.Tx) error {
		for _, id := range over {
			if _, err := tx.Exec("UPDATE chats SET is_muted = 0, muted_until = NULL WHERE id = ?;", id); err != nil {
				return err
			}
		}
		return nil
	})
}

// SetChatMute sets or toggles mute state and optional expiration timestamp.
func (s *AccountStore) SetChatMute(chatID string, muted *bool, mutedUntil *string) (domain.ChatSummary, error) {
	s.writeMu.Lock()
	var current int
	var end sql.NullString
	if err := s.db.QueryRow("SELECT is_muted, muted_until FROM chats WHERE id = ?;", chatID).Scan(&current, &end); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.ChatSummary{}, ErrNotFound
		}
		return domain.ChatSummary{}, err
	}
	target := current == 0 || past(end.String)
	if muted != nil {
		target = *muted
	}
	var until sql.NullString
	if target && mutedUntil != nil && *mutedUntil != "" {
		until = sql.NullString{String: *mutedUntil, Valid: true}
	}
	_, err := s.db.Exec("UPDATE chats SET is_muted = ?, muted_until = ?, updated_at = ? WHERE id = ?;", boolToInt(target), until, nowISO(), chatID)
	s.writeMu.Unlock()
	if err != nil {
		return domain.ChatSummary{}, err
	}
	details, err := s.GetChat(chatID)
	return details.ChatSummary, err
}

// SaveDraft persists the composer draft for a chat.
func (s *AccountStore) SaveDraft(chatID, draft string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	res, err := s.db.Exec("UPDATE chats SET draft_text = ?, updated_at = ? WHERE id = ?;", draft, nowISO(), chatID)
	if err != nil {
		return err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

// UnreadTotal returns the total unread count across all non-archived chats.
func (s *AccountStore) UnreadTotal() (int, error) {
	var total int
	err := s.db.QueryRow("SELECT COALESCE(SUM(unread_count), 0) FROM chats WHERE is_archived = 0;").Scan(&total)
	return total, err
}

// HasChat reports whether a chat exists in this account store.
func (s *AccountStore) HasChat(chatID string) bool {
	var exists int
	err := s.db.QueryRow("SELECT 1 FROM chats WHERE id = ?;", chatID).Scan(&exists)
	return err == nil && exists == 1
}

// IncrementUnread increments unread_count for an existing chat.
func (s *AccountStore) IncrementUnread(chatID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	res, err := s.db.Exec("UPDATE chats SET unread_count = unread_count + 1, updated_at = ? WHERE id = ?;", nowISO(), chatID)
	if err != nil {
		return err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return ErrNotFound
	}
	return nil
}

// SetChatPresence updates a chat's inbound partner presence state and optional lastSeenAt timestamp.
func (s *AccountStore) SetChatPresence(chatID string, presence domain.PresenceState, lastSeenAt string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var res sql.Result
	var err error
	if lastSeenAt != "" {
		res, err = s.db.Exec("UPDATE chats SET presence = ?, last_seen_at = ?, updated_at = ? WHERE id = ?;", string(presence), normalizeTimestamp(lastSeenAt), nowISO(), chatID)
	} else {
		res, err = s.db.Exec("UPDATE chats SET presence = ?, updated_at = ? WHERE id = ?;", string(presence), nowISO(), chatID)
	}
	if err != nil {
		return err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return ErrNotFound
	}
	return nil
}

// UpdateMessageStatus updates the delivery status of a message if it exists.
// It never downgrades a message from "read" back to "delivered" or "sent".
func (s *AccountStore) UpdateMessageStatus(chatID, messageID string, status domain.MessageStatus) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var current string
	if err := s.db.QueryRow("SELECT status FROM messages WHERE id = ? AND chat_id = ?;", messageID, chatID).Scan(&current); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if statusRank(status) < statusRank(domain.MessageStatus(current)) {
		return nil
	}
	_, err := s.db.Exec("UPDATE messages SET status = ? WHERE id = ? AND chat_id = ?;", string(status), messageID, chatID)
	return err
}

func statusRank(status domain.MessageStatus) int {
	switch status {
	case domain.MessageStatusSending:
		return 0
	case domain.MessageStatusSent:
		return 1
	case domain.MessageStatusDelivered:
		return 2
	case domain.MessageStatusRead:
		return 3
	default:
		return 1
	}
}

// MarkRead marks incoming messages up to upToMessageID as read, or all without one. What came later stays unread.
func (s *AccountStore) MarkRead(chatID, upToMessageID string) error {
	at := ""
	if upToMessageID != "" {
		_ = s.db.QueryRow("SELECT created_at FROM messages WHERE id = ? AND chat_id = ?;", upToMessageID, chatID).Scan(&at)
	}
	return s.MarkReadUntil(chatID, at)
}

// MarkReadUntil marks what came until then as read; "" is everything.
func (s *AccountStore) MarkReadUntil(chatID, at string) error {
	return s.write(func(tx *sql.Tx) error {
		if _, err := tx.Exec(`UPDATE messages SET status = 'read'
			WHERE chat_id = ?1 AND from_me = 0 AND status != 'read' AND (?2 = '' OR created_at <= ?2);`, chatID, at); err != nil {
			return err
		}
		res, err := tx.Exec("UPDATE chats SET unread_count = "+stillUnread+", updated_at = ?2 WHERE id = ?1;", chatID, nowISO())
		if err != nil {
			return err
		}
		if affected, _ := res.RowsAffected(); affected == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// ReadOne takes one message out of what is unread.
func (s *AccountStore) ReadOne(chatID, messageID string) error {
	return s.write(func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE messages SET status = 'read' WHERE id = ? AND chat_id = ? AND from_me = 0 AND status != 'read';", messageID, chatID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil
		}
		_, err = tx.Exec("UPDATE chats SET unread_count = max(0, unread_count - 1) WHERE id = ?;", chatID)
		return err
	})
}

// stillUnread is a chat's number after some of its messages were read or taken away.
const stillUnread = "min(unread_count, (SELECT COUNT(*) FROM messages m WHERE m.chat_id = chats.id AND m.from_me = 0 AND m.status != 'read'))"

// --- Messages ---

func computeSearchBody(msg domain.MessageRecord) string {
	if msg.Deleted || msg.DeletedScope != "" {
		return ""
	}
	parts := make([]string, 0, 4)
	if msg.Body != "" {
		parts = append(parts, msg.Body)
	}
	if msg.Media != nil {
		if msg.Media.Caption != "" && msg.Media.Caption != msg.Body {
			parts = append(parts, msg.Media.Caption)
		}
		if msg.Media.FileName != "" {
			parts = append(parts, msg.Media.FileName)
		}
	}
	if msg.Poll != nil {
		if msg.Poll.Question != "" {
			parts = append(parts, msg.Poll.Question)
		}
		for _, opt := range msg.Poll.Options {
			if opt.Label != "" {
				parts = append(parts, opt.Label)
			}
		}
	}
	return text.NormalizeSearchText(strings.Join(parts, " "))
}

// UpsertMessage inserts or updates a single message (including reactions & poll data)
// and refreshes the owning chat's last_message_id / last_activity_at.
func (s *AccountStore) UpsertMessage(msg domain.MessageRecord) error {
	return s.UpsertMessagesBatch([]domain.MessageRecord{msg})
}

// UpsertMessagesBatch inserts or updates multiple messages in a single transaction.
func (s *AccountStore) UpsertMessagesBatch(msgs []domain.MessageRecord) error {
	return s.upsert(msgs, false)
}

// AddUnread stores a message that is new in its chat and counts it there: both, or neither.
func (s *AccountStore) AddUnread(msg domain.MessageRecord) error {
	return s.upsert([]domain.MessageRecord{msg}, true)
}

func (s *AccountStore) upsert(msgs []domain.MessageRecord, unread bool) error {
	if len(msgs) == 0 {
		return nil
	}

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmtMsg, err := tx.Prepare(`
INSERT INTO messages (
	id, chat_id, account_id, sender_id, sender_name, sender_color,
	from_me, kind, body, search_body, dir, status, reply_to_id,
	media_sha256, media_json, voice_note_json, is_starred,
	edited_at, deleted_scope, created_at, extra, sender_jid, raw
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
	sender_name     = excluded.sender_name,
	sender_color    = excluded.sender_color,
	kind            = excluded.kind,
	body            = excluded.body,
	search_body     = excluded.search_body,
	dir             = excluded.dir,
	-- A receipt can be faster than what is written down about the sending: a tick never goes back
	status          = CASE WHEN messages.from_me = 1 AND (messages.status = 'read' OR messages.status = 'delivered' AND excluded.status != 'read')
		THEN messages.status ELSE excluded.status END,
	reply_to_id     = excluded.reply_to_id,
	media_sha256    = COALESCE(excluded.media_sha256, messages.media_sha256),
	media_json      = excluded.media_json,
	voice_note_json = excluded.voice_note_json,
	is_starred      = excluded.is_starred,
	edited_at       = excluded.edited_at,
	deleted_scope   = excluded.deleted_scope,
	created_at      = CASE WHEN messages.from_me = 1 THEN excluded.created_at ELSE messages.created_at END,
	extra           = excluded.extra,
	sender_jid      = CASE WHEN excluded.sender_jid = '' THEN messages.sender_jid ELSE excluded.sender_jid END,
	raw             = COALESCE(excluded.raw, messages.raw)
WHERE messages.deleted_scope IS NULL;`) // deleted stays deleted
	if err != nil {
		return err
	}
	defer stmtMsg.Close()

	stmtChatMeta, err := tx.Prepare(`
UPDATE chats
SET last_message_id  = (SELECT id FROM messages WHERE chat_id = ?5 ORDER BY created_at DESC, rowid DESC LIMIT 1),
    -- One's own message gets WhatsApp's time once it is sent, which can be earlier than this computer's
    last_activity_at = CASE WHEN last_activity_at <= ?1 OR (?4 AND last_message_id = ?2) THEN ?1 ELSE last_activity_at END,
    is_new           = 0,
    updated_at       = ?3
WHERE id = ?5;`)
	if err != nil {
		return err
	}
	defer stmtChatMeta.Close()

	now := nowISO()
	for _, msg := range msgs {
		if strings.TrimSpace(msg.ID) == "" || strings.TrimSpace(msg.ChatID) == "" {
			return fmt.Errorf("%w: message id and chatId are required", ErrValidation)
		}
		if msg.AccountID == "" {
			msg.AccountID = s.accountID
		}
		if msg.Kind == "" {
			msg.Kind = domain.MessageKindText
		}
		if msg.Status == "" {
			msg.Status = domain.MessageStatusSent
		}
		if msg.CreatedAt == "" {
			msg.CreatedAt = now
		} else {
			msg.CreatedAt = normalizeTimestamp(msg.CreatedAt)
		}
		if msg.Dir == "" {
			msg.Dir = domain.TextDirection(text.DetectDirection(msg.Body))
		}

		var replyTo, mediaSHA, mediaJSON, voiceJSON, editedAt, deletedScope sql.NullString
		if msg.ReplyToMessageID != "" {
			replyTo = sql.NullString{String: msg.ReplyToMessageID, Valid: true}
		}
		if msg.Media != nil {
			raw, err := json.Marshal(msg.Media)
			if err != nil {
				return err
			}
			mediaJSON = sql.NullString{String: string(raw), Valid: true}
			if len(msg.Media.MediaID) == 64 {
				mediaSHA = sql.NullString{String: msg.Media.MediaID, Valid: true}
			}
		}
		if msg.VoiceNote != nil {
			raw, err := json.Marshal(msg.VoiceNote)
			if err != nil {
				return err
			}
			voiceJSON = sql.NullString{String: string(raw), Valid: true}
			if !mediaSHA.Valid && len(msg.VoiceNote.MediaID) == 64 {
				mediaSHA = sql.NullString{String: msg.VoiceNote.MediaID, Valid: true}
			}
		}
		if msg.EditedAt != "" {
			editedAt = sql.NullString{String: normalizeTimestamp(msg.EditedAt), Valid: true}
		}
		if msg.Deleted || msg.DeletedScope != "" {
			scope := msg.DeletedScope
			if scope == "" {
				scope = "everyone"
			}
			deletedScope = sql.NullString{String: scope, Valid: true}
		}

		searchBody := computeSearchBody(msg)

		res, err := stmtMsg.Exec(
			msg.ID, msg.ChatID, msg.AccountID, msg.SenderID, msg.SenderName, msg.SenderColor,
			boolToInt(msg.FromMe), string(msg.Kind), msg.Body, searchBody, string(msg.Dir),
			string(msg.Status), replyTo, mediaSHA, mediaJSON, voiceJSON,
			boolToInt(msg.IsStarred), editedAt, deletedScope, msg.CreatedAt,
			writeExtra(msg.MessageExtra), msg.SenderJID, msg.Raw,
		)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err == nil && n == 0 {
			continue
		}
		if msg.Small != nil && len(msg.Small.Raw) > 0 {
			was, err := json.Marshal(msg.Small.Media)
			if err != nil {
				return err
			}
			if _, err := tx.Exec("INSERT OR IGNORE INTO small_files (message_id, media, raw) VALUES (?, ?, ?);", msg.ID, string(was), msg.Small.Raw); err != nil {
				return err
			}
		}
		if msg.Deleted {
			if err := leaving(tx, "id = ?", msg.ID); err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE messages SET media_sha256 = NULL WHERE id = ?;", msg.ID); err != nil {
				return err
			}
		}

		if msg.Reactions != nil {
			if _, err := tx.Exec("DELETE FROM message_reactions WHERE message_id = ?;", msg.ID); err != nil {
				return err
			}
			for _, r := range msg.Reactions {
				updated := normalizeTimestamp(r.UpdatedAt)
				if updated == "" {
					updated = now
				}
				// Old chats can have one person under both their addresses: that is one reaction, the last
				if _, err := tx.Exec("DELETE FROM message_reactions WHERE message_id = ? AND sender_id = ?;", msg.ID, r.SenderID); err != nil {
					return err
				}
				if _, err := tx.Exec(`
INSERT INTO message_reactions (message_id, sender_id, emoji, sender_name, from_me, updated_at)
VALUES (?, ?, ?, ?, ?, ?);`, msg.ID, r.SenderID, r.Emoji, r.SenderName, boolToInt(r.FromMe), updated); err != nil {
					return err
				}
			}
		}

		if msg.Poll != nil {
			optJSON, err := json.Marshal(msg.Poll.Options)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(`
INSERT INTO message_polls (message_id, question, multi_select, options_json, total_votes, updated_at)
VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(message_id) DO UPDATE SET
	question     = excluded.question,
	multi_select = excluded.multi_select,
	options_json = excluded.options_json,
	total_votes  = excluded.total_votes,
	updated_at   = excluded.updated_at;`,
				msg.ID, msg.Poll.Question, boolToInt(msg.Poll.MultiSelect), string(optJSON), msg.Poll.TotalVotes, now,
			); err != nil {
				return err
			}
		}

		if _, err := stmtChatMeta.Exec(msg.CreatedAt, msg.ID, now, boolToInt(msg.FromMe), msg.ChatID); err != nil {
			return err
		}
	}

	if unread {
		for _, msg := range msgs {
			if _, err := tx.Exec("UPDATE chats SET unread_count = unread_count + 1 WHERE id = ?;", msg.ChatID); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

// GetMessage loads a single message with its reactions and poll data.
func (s *AccountStore) GetMessage(messageID string) (domain.MessageRecord, error) {
	row := s.db.QueryRow(`
SELECT id, chat_id, account_id, sender_id, sender_name, sender_color,
	from_me, kind, body, dir, status, reply_to_id,
	media_json, voice_note_json, is_starred, edited_at, deleted_scope, created_at, extra, sender_jid
FROM messages WHERE id = ?;`, messageID)
	msg, err := scanMessageRow(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return domain.MessageRecord{}, ErrNotFound
		}
		return domain.MessageRecord{}, err
	}
	hydrated := []domain.MessageRecord{msg}
	if err := s.hydrateMessages(hydrated); err != nil {
		return domain.MessageRecord{}, err
	}
	return hydrated[0], nil
}

// ListMessages returns messages in chronological ASC order for a chat with cursor pagination.
// WhatsApp's times are whole seconds: within one, the order they came in counts (rowid).
// beforeCursor fetches older messages; afterCursor fetches newer messages.
func (s *AccountStore) ListMessages(chatID, beforeCursor, afterCursor string, limit int) ([]domain.MessageRecord, string, string, error) {
	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}

	var query string
	var args []any
	reverse := false

	switch {
	case afterCursor != "":
		cTime, cID, err := decodeMessageCursor(afterCursor)
		if err != nil {
			return nil, "", "", fmt.Errorf("%w: invalid afterCursor", ErrValidation)
		}
		query = `
SELECT id, chat_id, account_id, sender_id, sender_name, sender_color,
	from_me, kind, body, dir, status, reply_to_id,
	media_json, voice_note_json, is_starred, edited_at, deleted_scope, created_at, extra, sender_jid
FROM messages
WHERE chat_id = ? AND (created_at > ? OR (created_at = ? AND rowid > (SELECT rowid FROM messages WHERE id = ?)))
ORDER BY created_at ASC, rowid ASC
LIMIT ?;`
		args = []any{chatID, cTime, cTime, cID, limit + 1}

	case beforeCursor != "":
		cTime, cID, err := decodeMessageCursor(beforeCursor)
		if err != nil {
			return nil, "", "", fmt.Errorf("%w: invalid beforeCursor", ErrValidation)
		}
		query = `
SELECT id, chat_id, account_id, sender_id, sender_name, sender_color,
	from_me, kind, body, dir, status, reply_to_id,
	media_json, voice_note_json, is_starred, edited_at, deleted_scope, created_at, extra, sender_jid
FROM messages
WHERE chat_id = ? AND (created_at < ? OR (created_at = ? AND rowid < (SELECT rowid FROM messages WHERE id = ?)))
ORDER BY created_at DESC, rowid DESC
LIMIT ?;`
		args = []any{chatID, cTime, cTime, cID, limit + 1}
		reverse = true

	default:
		query = `
SELECT id, chat_id, account_id, sender_id, sender_name, sender_color,
	from_me, kind, body, dir, status, reply_to_id,
	media_json, voice_note_json, is_starred, edited_at, deleted_scope, created_at, extra, sender_jid
FROM messages
WHERE chat_id = ?
ORDER BY created_at DESC, rowid DESC
LIMIT ?;`
		args = []any{chatID, limit + 1}
		reverse = true
	}

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, "", "", err
	}
	defer rows.Close()

	items := make([]domain.MessageRecord, 0)
	for rows.Next() {
		msg, err := scanMessageRow(rows)
		if err != nil {
			return nil, "", "", err
		}
		items = append(items, msg)
	}
	if err := rows.Err(); err != nil {
		return nil, "", "", err
	}

	hasMore := len(items) > limit
	if hasMore {
		items = items[:limit]
	}

	if reverse {
		for i, j := 0, len(items)-1; i < j; i, j = i+1, j-1 {
			items[i], items[j] = items[j], items[i]
		}
	}

	if err := s.hydrateMessages(items); err != nil {
		return nil, "", "", err
	}

	var prevCursor, nextCursor string
	if len(items) > 0 {
		first := items[0]
		last := items[len(items)-1]
		if reverse && hasMore {
			prevCursor = encodeMessageCursor(first.CreatedAt, first.ID)
		}
		if !reverse && hasMore {
			nextCursor = encodeMessageCursor(last.CreatedAt, last.ID)
		}
		if beforeCursor != "" {
			nextCursor = encodeMessageCursor(last.CreatedAt, last.ID)
		}
		if afterCursor != "" {
			prevCursor = encodeMessageCursor(first.CreatedAt, first.ID)
		}
	}

	return items, prevCursor, nextCursor, nil
}

// AllMessagesForExport returns all messages in a chat ordered chronologically ASC.
func (s *AccountStore) AllMessagesForExport(chatID string) ([]domain.MessageRecord, error) {
	rows, err := s.db.Query(`
SELECT id, chat_id, account_id, sender_id, sender_name, sender_color,
	from_me, kind, body, dir, status, reply_to_id,
	media_json, voice_note_json, is_starred, edited_at, deleted_scope, created_at, extra, sender_jid
FROM messages
WHERE chat_id = ?
ORDER BY created_at ASC, rowid ASC;`, chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]domain.MessageRecord, 0)
	for rows.Next() {
		msg, err := scanMessageRow(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, msg)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// One question can name only so many
	for part := range slices.Chunk(items, 500) {
		if err := s.hydrateMessages(part); err != nil {
			return nil, err
		}
	}
	return items, nil
}

// EditMessage updates a message's body, bidi dir, search_body, and edited_at timestamp.
func (s *AccountStore) EditMessage(chatID, messageID, newText string) (domain.MessageRecord, error) {
	return s.EditMessageAt(chatID, messageID, newText, "")
}

// EditMessageAt is for a change made elsewhere; "" is now.
func (s *AccountStore) EditMessageAt(chatID, messageID, newText, editedAt string) (domain.MessageRecord, error) {
	trimmed := strings.TrimSpace(newText)
	if trimmed == "" {
		return domain.MessageRecord{}, fmt.Errorf("%w: edited text cannot be empty", ErrValidation)
	}

	s.writeMu.Lock()
	var deletedScope sql.NullString
	var mediaJSON sql.NullString
	if err := s.db.QueryRow("SELECT deleted_scope, media_json FROM messages WHERE id = ? AND chat_id = ?;", messageID, chatID).Scan(&deletedScope, &mediaJSON); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.MessageRecord{}, ErrNotFound
		}
		return domain.MessageRecord{}, err
	}
	if deletedScope.Valid {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, fmt.Errorf("%w: cannot edit a deleted message", ErrValidation)
	}

	var searchParts = []string{trimmed}
	if mediaJSON.Valid {
		var m domain.MediaAttachment
		if json.Unmarshal([]byte(mediaJSON.String), &m) == nil {
			if m.FileName != "" {
				searchParts = append(searchParts, m.FileName)
			}
			m.Caption = trimmed
			if raw, err := json.Marshal(m); err == nil {
				mediaJSON.String = string(raw)
			}
		}
	}
	dir := text.DetectDirection(trimmed)
	searchBody := text.NormalizeSearchText(strings.Join(searchParts, " "))
	if editedAt == "" {
		editedAt = nowISO()
	}

	_, err := s.db.Exec(`
UPDATE messages
SET body = ?, search_body = ?, dir = ?, edited_at = ?, media_json = ?
WHERE id = ? AND chat_id = ?;`, trimmed, searchBody, dir, editedAt, mediaJSON, messageID, chatID)
	s.writeMu.Unlock()
	if err != nil {
		return domain.MessageRecord{}, err
	}
	return s.GetMessage(messageID)
}

// DeleteMessage converts a message into a soft-delete tombstone and clears its FTS entry.
func (s *AccountStore) DeleteMessage(chatID, messageID, scope string) (domain.MessageRecord, error) {
	if scope == "" {
		scope = "everyone"
	}
	if scope != "me" && scope != "everyone" {
		return domain.MessageRecord{}, fmt.Errorf("%w: invalid delete scope %q", ErrValidation, scope)
	}

	s.writeMu.Lock()
	tx, err := s.db.Begin()
	if err != nil {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if err := leaving(tx, "id = ?", messageID); err != nil {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, err
	}
	res, err := tx.Exec(`
UPDATE messages
SET deleted_scope = CASE WHEN deleted_scope = 'me' THEN 'me' ELSE ? END, body = '', search_body = '', dir = 'ltr',
    media_sha256 = NULL, media_json = NULL, voice_note_json = NULL, is_starred = 0, raw = NULL, extra = '{}'
WHERE id = ? AND chat_id = ?;`, scope, messageID, chatID)
	if err != nil {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, ErrNotFound
	}
	_, _ = tx.Exec("DELETE FROM message_reactions WHERE message_id = ?;", messageID)
	_, _ = tx.Exec("DELETE FROM message_polls WHERE message_id = ?;", messageID)
	_, _ = tx.Exec("DELETE FROM copies WHERE message_id = ?1 OR id = ?1;", messageID)
	_, _ = tx.Exec("DELETE FROM small_files WHERE message_id = ?;", messageID)

	if err := tx.Commit(); err != nil {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, err
	}
	s.writeMu.Unlock()
	return s.GetMessage(messageID)
}

// ToggleReaction adds or removes a reaction emoji by senderID on a message.
func (s *AccountStore) ToggleReaction(chatID, messageID, senderID, senderName string, fromMe bool, emoji string) (domain.MessageRecord, error) {
	if strings.TrimSpace(emoji) == "" {
		return domain.MessageRecord{}, fmt.Errorf("%w: emoji cannot be empty", ErrValidation)
	}
	if senderID == "" {
		senderID = "me"
	}

	s.writeMu.Lock()
	var deletedScope sql.NullString
	if err := s.db.QueryRow("SELECT deleted_scope FROM messages WHERE id = ? AND chat_id = ?;", messageID, chatID).Scan(&deletedScope); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.MessageRecord{}, ErrNotFound
		}
		return domain.MessageRecord{}, err
	}
	if deletedScope.Valid {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, ErrNotFound
	}

	var exists int
	_ = s.db.QueryRow("SELECT 1 FROM message_reactions WHERE message_id = ? AND sender_id = ? AND emoji = ?;", messageID, senderID, emoji).Scan(&exists)
	var err error
	// One reaction a person, as on the phone: another emoji takes the place of the first
	_, err = s.db.Exec("DELETE FROM message_reactions WHERE message_id = ? AND sender_id = ?;", messageID, senderID)
	if exists == 0 && err == nil {
		_, err = s.db.Exec(`
INSERT INTO message_reactions (message_id, sender_id, emoji, sender_name, from_me, updated_at)
VALUES (?, ?, ?, ?, ?, ?);`, messageID, senderID, emoji, senderName, boolToInt(fromMe), nowISO())
	}
	s.writeMu.Unlock()
	if err != nil {
		return domain.MessageRecord{}, err
	}
	return s.GetMessage(messageID)
}

// StarMessage sets or clears the starred flag on a message.
func (s *AccountStore) StarMessage(chatID, messageID string, starred bool) (domain.MessageRecord, error) {
	s.writeMu.Lock()
	res, err := s.db.Exec("UPDATE messages SET is_starred = ? WHERE id = ? AND chat_id = ? AND deleted_scope IS NULL;", boolToInt(starred), messageID, chatID)
	s.writeMu.Unlock()
	if err != nil {
		return domain.MessageRecord{}, err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return domain.MessageRecord{}, ErrNotFound
	}
	return s.GetMessage(messageID)
}

// VotePoll toggles a vote on a poll option, honoring single- vs multi-select mode.
func (s *AccountStore) VotePoll(chatID, messageID, voterID, optionID string) (domain.MessageRecord, error) {
	if voterID == "" {
		voterID = "me"
	}

	s.writeMu.Lock()
	var exists int
	if err := s.db.QueryRow("SELECT 1 FROM messages WHERE id = ? AND chat_id = ? AND deleted_scope IS NULL;", messageID, chatID).Scan(&exists); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.MessageRecord{}, ErrNotFound
		}
		return domain.MessageRecord{}, err
	}

	var question, optJSON string
	var multiSelect int
	if err := s.db.QueryRow("SELECT question, multi_select, options_json FROM message_polls WHERE message_id = ?;", messageID).Scan(&question, &multiSelect, &optJSON); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.MessageRecord{}, ErrNotFound
		}
		return domain.MessageRecord{}, err
	}

	var options []domain.PollOption
	if err := json.Unmarshal([]byte(optJSON), &options); err != nil {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, err
	}

	targetIdx := -1
	for i := range options {
		if options[i].ID == optionID {
			targetIdx = i
			break
		}
	}
	if targetIdx < 0 {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, fmt.Errorf("%w: poll option not found: %s", ErrValidation, optionID)
	}

	if multiSelect == 1 {
		if containsStr(options[targetIdx].VoterIDs, voterID) {
			options[targetIdx].VoterIDs = removeStr(options[targetIdx].VoterIDs, voterID)
			if voterID == "me" {
				options[targetIdx].VotedByMe = false
			}
		} else {
			options[targetIdx].VoterIDs = append(options[targetIdx].VoterIDs, voterID)
			if voterID == "me" {
				options[targetIdx].VotedByMe = true
			}
		}
	} else {
		wasVoted := containsStr(options[targetIdx].VoterIDs, voterID)
		for i := range options {
			options[i].VoterIDs = removeStr(options[i].VoterIDs, voterID)
			if voterID == "me" {
				options[i].VotedByMe = false
			}
		}
		if !wasVoted {
			options[targetIdx].VoterIDs = append(options[targetIdx].VoterIDs, voterID)
			if voterID == "me" {
				options[targetIdx].VotedByMe = true
			}
		}
	}

	totalVotes := 0
	for _, opt := range options {
		totalVotes += len(opt.VoterIDs)
	}
	newJSON, err := json.Marshal(options)
	if err != nil {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, err
	}

	_, err = s.db.Exec("UPDATE message_polls SET options_json = ?, total_votes = ?, updated_at = ? WHERE message_id = ?;", string(newJSON), totalVotes, nowISO(), messageID)
	s.writeMu.Unlock()
	if err != nil {
		return domain.MessageRecord{}, err
	}
	return s.GetMessage(messageID)
}

// ApplyPollVoteHashes replaces voterID's selection on a stored poll using the
// SHA-256 option hashes returned by whatsmeow.DecryptPollVote.
func (s *AccountStore) ApplyPollVoteHashes(chatID, messageID, voterID string, selectedHashes [][]byte) (domain.MessageRecord, error) {
	if voterID == "" {
		voterID = "me"
	}
	selectedSet := make(map[[32]byte]struct{}, len(selectedHashes))
	for _, h := range selectedHashes {
		if len(h) == sha256.Size {
			var key [32]byte
			copy(key[:], h)
			selectedSet[key] = struct{}{}
		}
	}

	s.writeMu.Lock()
	var exists int
	if err := s.db.QueryRow("SELECT 1 FROM messages WHERE id = ? AND chat_id = ? AND deleted_scope IS NULL;", messageID, chatID).Scan(&exists); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.MessageRecord{}, ErrNotFound
		}
		return domain.MessageRecord{}, err
	}

	var question, optJSON string
	var multiSelect int
	if err := s.db.QueryRow("SELECT question, multi_select, options_json FROM message_polls WHERE message_id = ?;", messageID).Scan(&question, &multiSelect, &optJSON); err != nil {
		s.writeMu.Unlock()
		if errors.Is(err, sql.ErrNoRows) {
			return domain.MessageRecord{}, ErrNotFound
		}
		return domain.MessageRecord{}, err
	}

	var options []domain.PollOption
	if err := json.Unmarshal([]byte(optJSON), &options); err != nil {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, err
	}

	for i := range options {
		optHash := sha256.Sum256([]byte(options[i].Label))
		_, voted := selectedSet[optHash]
		options[i].VoterIDs = removeStr(options[i].VoterIDs, voterID)
		if voted {
			options[i].VoterIDs = append(options[i].VoterIDs, voterID)
		}
		if voterID == "me" {
			options[i].VotedByMe = voted
		}
	}

	totalVotes := 0
	for _, opt := range options {
		totalVotes += len(opt.VoterIDs)
	}
	newJSON, err := json.Marshal(options)
	if err != nil {
		s.writeMu.Unlock()
		return domain.MessageRecord{}, err
	}

	_, err = s.db.Exec("UPDATE message_polls SET options_json = ?, total_votes = ?, updated_at = ? WHERE message_id = ?;", string(newJSON), totalVotes, nowISO(), messageID)
	s.writeMu.Unlock()
	if err != nil {
		return domain.MessageRecord{}, err
	}
	return s.GetMessage(messageID)
}

// --- Media & Links Drawer ---

// ListMedia returns items for the chat drawer tabs: "media", "documents", or "links".
func (s *AccountStore) ListMedia(chatID, category string) ([]domain.MediaItem, error) {
	rows, err := s.db.Query(`
SELECT id, chat_id, kind, body, media_json, voice_note_json, sender_name, created_at
FROM messages
WHERE chat_id = ? AND deleted_scope IS NULL
  AND (media_json IS NOT NULL OR voice_note_json IS NOT NULL OR body LIKE '%http%')
  AND kind != 'sticker' -- not something that was shared
ORDER BY created_at, rowid;`, chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]domain.MediaItem, 0)
	for rows.Next() {
		var msgID, cID, kind, body, senderName, createdAt string
		var mediaJSON, voiceJSON sql.NullString
		if err := rows.Scan(&msgID, &cID, &kind, &body, &mediaJSON, &voiceJSON, &senderName, &createdAt); err != nil {
			return nil, err
		}

		if mediaJSON.Valid {
			var m domain.MediaAttachment
			if json.Unmarshal([]byte(mediaJSON.String), &m) == nil {
				cat := "documents"
				if m.Kind == "image" || m.Kind == "video" || m.Kind == "audio" {
					cat = "media"
				}
				if category == "" || category == cat {
					// The small picture stays out of the list: with thousands of them that would be megabytes
					thumb := m.ThumbURL
					if m.Kind != "audio" && (thumb == "" || strings.HasPrefix(thumb, "data:")) {
						thumb = "/api/thumb?accountId=" + url.QueryEscape(s.accountID) + "&messageId=" + url.QueryEscape(msgID)
					}
					items = append(items, domain.MediaItem{
						MediaID:    m.MediaID,
						MessageID:  msgID,
						ChatID:     cID,
						Category:   cat,
						Kind:       m.Kind,
						MimeType:   m.MimeType,
						FileName:   m.FileName,
						URL:        m.FullURL,
						ThumbURL:   thumb,
						Caption:    m.Caption,
						SizeBytes:  m.SizeBytes,
						Width:      m.Width,
						Height:     m.Height,
						DurationMs: m.DurationMs,
						Gif:        m.Gif,
						Round:      m.Round,
						SenderName: senderName,
						CreatedAt:  createdAt,
					})
				}
			}
		}

		if voiceJSON.Valid {
			var v domain.VoiceNote
			if json.Unmarshal([]byte(voiceJSON.String), &v) == nil {
				if category == "" || category == "media" {
					items = append(items, domain.MediaItem{
						MediaID:    v.MediaID,
						MessageID:  msgID,
						ChatID:     cID,
						Category:   "media",
						Kind:       "audio",
						MimeType:   v.MimeType,
						URL:        v.URL,
						DurationMs: v.DurationMs,
						SenderName: senderName,
						CreatedAt:  createdAt,
					})
				}
			}
		}

		if category == "" || category == "links" {
			urls := urlExtractRegex.FindAllString(body, -1)
			for i, u := range urls {
				items = append(items, domain.MediaItem{
					MediaID:    fmt.Sprintf("%s-link-%d", msgID, i),
					MessageID:  msgID,
					ChatID:     cID,
					Category:   "links",
					Kind:       "link",
					URL:        u,
					SenderName: senderName,
					CreatedAt:  createdAt,
				})
			}
		}
	}

	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// --- FTS5 Full-Text Search ---

// SearchMessages executes an FTS5 prefix search over normalized Arabic + English
// message bodies, captions, file names, polls, and sender names.
func (s *AccountStore) SearchMessages(query, chatID string, kind domain.MessageKind, limit int) ([]domain.SearchHit, float64, error) {
	started := time.Now()
	ftsQuery := buildFTSPrefixQuery(query)
	if ftsQuery == "" {
		return []domain.SearchHit{}, 0, nil
	}

	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}

	conds := []string{
		"messages_fts MATCH ?",
		"m.deleted_scope IS NULL",
	}
	args := []any{ftsQuery}

	if chatID != "" {
		conds = append(conds, "m.chat_id = ?")
		args = append(args, chatID)
	}
	if kind != "" {
		conds = append(conds, "m.kind = ?")
		args = append(args, string(kind))
	}
	args = append(args, limit)

	// Inside one chat people go from the newest back; everywhere, the best match counts
	order := "bm25(messages_fts), m.created_at DESC"
	if chatID != "" {
		order = "m.created_at DESC"
	}

	sqlStr := fmt.Sprintf(`
SELECT m.id, m.chat_id, c.title, m.sender_name, m.from_me, m.kind, m.body, m.created_at,
       COALESCE(p.question, json_extract(m.media_json, '$.fileName'), '')
FROM messages_fts
JOIN messages m ON m.rowid = messages_fts.rowid
JOIN chats c ON c.id = m.chat_id
LEFT JOIN message_polls p ON p.message_id = m.id
WHERE %s
ORDER BY %s
LIMIT ?;`, strings.Join(conds, " AND "), order)

	rows, err := s.db.Query(sqlStr, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("store: fts5 search: %w", err)
	}
	defer rows.Close()

	hits := make([]domain.SearchHit, 0)
	for rows.Next() {
		var h domain.SearchHit
		var body, pollQuestion string
		if err := rows.Scan(&h.MessageID, &h.ChatID, &h.ChatTitle, &h.SenderName, &h.FromMe, &h.Kind, &body, &h.CreatedAt, &pollQuestion); err != nil {
			return nil, 0, err
		}
		source := body
		if source == "" {
			source = pollQuestion
		}
		h.Snippet = text.BuildSnippet(source, query)
		h.Dir = domain.TextDirection(text.DetectDirection(source))
		hits = append(hits, h)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}

	tookMs := float64(time.Since(started).Microseconds()) / 1000.0
	return hits, tookMs, nil
}

// spellings are the ways a word without hamza can stand in a name: احمد, أحمد, إحمد, آحمد; فاطمه, فاطمة; مني, منى.
func spellings(word string) []string {
	all := []string{word}
	for _, start := range []string{"ا", "الا"} {
		if rest, ok := strings.CutPrefix(word, start); ok && rest != "" {
			for _, a := range []string{"أ", "إ", "آ"} {
				all = append(all, strings.TrimSuffix(start, "ا")+a+rest)
			}
		}
	}
	for _, one := range slices.Clone(all) {
		if rest, ok := strings.CutSuffix(one, "ه"); ok {
			all = append(all, rest+"ة")
		} else if rest, ok := strings.CutSuffix(one, "ي"); ok {
			all = append(all, rest+"ى")
		}
	}
	return all
}

// buildFTSPrefixQuery normalizes text and formats each word token as a quoted
// FTS5 prefix expression ("token"*) to prevent syntax errors on punctuation.
func buildFTSPrefixQuery(raw string) string {
	norm := text.NormalizeSearchText(raw)
	if norm == "" {
		return ""
	}
	tokens := strings.FieldsFunc(norm, func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	if len(tokens) == 0 {
		return ""
	}
	typed := strings.FieldsFunc(strings.ToLower(raw), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	parts := make([]string, 0, len(tokens))
	for _, tok := range tokens {
		if tok == "" {
			continue
		}
		// Names stand in the index as they were saved, and most people write without hamza: ask for each spelling
		all := spellings(tok)
		if i := len(parts); len(typed) == len(tokens) && !slices.Contains(all, typed[i]) {
			all = append(all, typed[i])
		}
		for i, one := range all {
			all[i] = `"` + strings.ReplaceAll(one, `"`, `""`) + `"*`
		}
		either := strings.Join(all, " OR ")
		if len(all) > 1 {
			either = "(" + either + ")"
		}
		parts = append(parts, either)
	}
	return strings.Join(parts, " AND ")
}

// --- Backups metadata ---

// UpsertBackup records metadata for a completed backup archive.
func (s *AccountStore) UpsertBackup(b domain.BackupInfo) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	createdAt := normalizeTimestamp(b.CreatedAt)
	if createdAt == "" {
		createdAt = nowISO()
	}
	_, err := s.db.Exec(`
INSERT INTO backups (
	id, account_id, account_name, file_path, size_bytes,
	message_count, media_count, chat_count, encrypted,
	includes_media, sha256, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
	file_path      = excluded.file_path,
	size_bytes     = excluded.size_bytes,
	message_count  = excluded.message_count,
	media_count    = excluded.media_count,
	chat_count     = excluded.chat_count,
	encrypted      = excluded.encrypted,
	includes_media = excluded.includes_media,
	sha256         = excluded.sha256;`,
		b.ID, b.AccountID, b.AccountName, b.FilePath, b.SizeBytes,
		b.MessageCount, b.MediaCount, b.ChatCount, boolToInt(b.Encrypted),
		boolToInt(b.IncludesMedia), b.SHA256, createdAt,
	)
	return err
}

// ListBackups returns recorded backups ordered newest first.
func (s *AccountStore) ListBackups() ([]domain.BackupInfo, error) {
	rows, err := s.db.Query(`
SELECT id, account_id, account_name, file_path, size_bytes,
	message_count, media_count, chat_count, encrypted,
	includes_media, sha256, created_at
FROM backups
ORDER BY created_at DESC;`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]domain.BackupInfo, 0)
	for rows.Next() {
		var b domain.BackupInfo
		var encrypted, includesMedia int
		if err := rows.Scan(
			&b.ID, &b.AccountID, &b.AccountName, &b.FilePath, &b.SizeBytes,
			&b.MessageCount, &b.MediaCount, &b.ChatCount, &encrypted,
			&includesMedia, &b.SHA256, &b.CreatedAt,
		); err != nil {
			return nil, err
		}
		b.Encrypted = encrypted == 1
		b.IncludesMedia = includesMedia == 1
		out = append(out, b)
	}
	return out, rows.Err()
}

// --- Helpers ---

type rowScanner interface {
	Scan(dest ...any) error
}

func scanMessageRow(r rowScanner) (domain.MessageRecord, error) {
	var msg domain.MessageRecord
	var fromMe, isStarred int
	var replyTo, mediaJSON, voiceJSON, editedAt, deletedScope sql.NullString
	var dir, status, kind, extra string

	if err := r.Scan(
		&msg.ID, &msg.ChatID, &msg.AccountID, &msg.SenderID, &msg.SenderName, &msg.SenderColor,
		&fromMe, &kind, &msg.Body, &dir, &status, &replyTo,
		&mediaJSON, &voiceJSON, &isStarred, &editedAt, &deletedScope, &msg.CreatedAt,
		&extra, &msg.SenderJID,
	); err != nil {
		return domain.MessageRecord{}, err
	}

	msg.FromMe = fromMe == 1
	msg.Kind = domain.MessageKind(kind)
	msg.Dir = domain.TextDirection(dir)
	msg.Status = domain.MessageStatus(status)
	msg.IsStarred = isStarred == 1
	msg.Reactions = []domain.Reaction{}
	readExtra(extra, &msg.MessageExtra)

	if replyTo.Valid {
		msg.ReplyToMessageID = replyTo.String
	}
	if editedAt.Valid {
		msg.EditedAt = editedAt.String
	}
	if deletedScope.Valid {
		msg.Deleted = true
		msg.DeletedScope = deletedScope.String
	}
	if mediaJSON.Valid {
		var m domain.MediaAttachment
		if err := json.Unmarshal([]byte(mediaJSON.String), &m); err != nil {
			return domain.MessageRecord{}, fmt.Errorf("store: unmarshal media_json for message %s: %w", msg.ID, err)
		}
		msg.Media = &m
	}
	if voiceJSON.Valid {
		var v domain.VoiceNote
		if err := json.Unmarshal([]byte(voiceJSON.String), &v); err != nil {
			return domain.MessageRecord{}, fmt.Errorf("store: unmarshal voice_note_json for message %s: %w", msg.ID, err)
		}
		msg.VoiceNote = &v
	}
	// Kept as a file by the first versions
	if m := msg.Media; m != nil && msg.Kind == domain.MessageKindAudio && msg.VoiceNote == nil && m.FileName == "" {
		msg.VoiceNote = &domain.VoiceNote{MediaID: m.MediaID, URL: m.FullURL, MimeType: m.MimeType, DurationMs: m.DurationMs, Waveform: NoWaveform()}
		msg.Media = nil
	}
	return msg, nil
}

// NoWaveform is a quiet, even line for a sound nobody described.
func NoWaveform() []float64 {
	flat := make([]float64, 64)
	for i := range flat {
		flat[i] = 0.2
	}
	return flat
}

func (s *AccountStore) hydrateMessages(msgs []domain.MessageRecord) error {
	if len(msgs) == 0 {
		return nil
	}

	index := make(map[string]int, len(msgs))
	placeholders := make([]string, len(msgs))
	args := make([]any, len(msgs))
	for i, m := range msgs {
		index[m.ID] = i
		placeholders[i] = "?"
		args[i] = m.ID
		if msgs[i].Reactions == nil {
			msgs[i].Reactions = []domain.Reaction{}
		}
	}
	inClause := strings.Join(placeholders, ",")

	// Hydrate reactions.
	rRows, err := s.db.Query(fmt.Sprintf(`
SELECT message_id, sender_id, emoji, sender_name, from_me, updated_at
FROM message_reactions
WHERE message_id IN (%s)
ORDER BY updated_at ASC;`, inClause), args...)
	if err != nil {
		return err
	}
	defer rRows.Close()
	for rRows.Next() {
		var msgID string
		var r domain.Reaction
		var fromMe int
		if err := rRows.Scan(&msgID, &r.SenderID, &r.Emoji, &r.SenderName, &fromMe, &r.UpdatedAt); err != nil {
			return err
		}
		r.FromMe = fromMe == 1
		if idx, ok := index[msgID]; ok {
			msgs[idx].Reactions = append(msgs[idx].Reactions, r)
		}
	}
	if err := rRows.Err(); err != nil {
		return err
	}

	// Hydrate polls.
	pRows, err := s.db.Query(fmt.Sprintf(`
SELECT message_id, question, multi_select, options_json, total_votes
FROM message_polls
WHERE message_id IN (%s);`, inClause), args...)
	if err != nil {
		return err
	}
	defer pRows.Close()
	for pRows.Next() {
		var msgID, question, optJSON string
		var multiSelect, totalVotes int
		if err := pRows.Scan(&msgID, &question, &multiSelect, &optJSON, &totalVotes); err != nil {
			return err
		}
		var options []domain.PollOption
		if err := json.Unmarshal([]byte(optJSON), &options); err != nil {
			return err
		}
		if idx, ok := index[msgID]; ok {
			msgs[idx].Poll = &domain.PollData{
				Question:    question,
				MultiSelect: multiSelect == 1,
				Options:     options,
				TotalVotes:  totalVotes,
			}
		}
	}
	return pRows.Err()
}

func nowISO() string {
	return domain.NowISO()
}

func normalizeTimestamp(raw string) string {
	if raw == "" {
		return ""
	}
	if t, err := time.Parse(time.RFC3339Nano, raw); err == nil {
		return domain.FormatTimestamp(t)
	}
	return raw
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func containsStr(slice []string, target string) bool {
	for _, s := range slice {
		if s == target {
			return true
		}
	}
	return false
}

func removeStr(slice []string, target string) []string {
	out := make([]string, 0, len(slice))
	for _, s := range slice {
		if s != target {
			out = append(out, s)
		}
	}
	return out
}

func encodeChatCursor(isPinned int, lastActivityAt, id string) string {
	raw := fmt.Sprintf("%d|%s|%s", isPinned, lastActivityAt, id)
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodeChatCursor(cursor string) (int, string, string, error) {
	b, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return 0, "", "", err
	}
	parts := strings.SplitN(string(b), "|", 3)
	if len(parts) != 3 {
		return 0, "", "", errors.New("malformed chat cursor")
	}
	pinned := 0
	if parts[0] == "1" {
		pinned = 1
	}
	return pinned, parts[1], parts[2], nil
}

func encodeMessageCursor(createdAt, id string) string {
	raw := createdAt + "|" + id
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodeMessageCursor(cursor string) (string, string, error) {
	b, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return "", "", err
	}
	parts := strings.SplitN(string(b), "|", 2)
	if len(parts) != 2 {
		return "", "", errors.New("malformed message cursor")
	}
	return parts[0], parts[1], nil
}
