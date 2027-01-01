package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

const schemaV2 = `
ALTER TABLE chats ADD COLUMN extra TEXT NOT NULL DEFAULT '{}';
-- Opened from the contacts, nothing written yet: not in the list
ALTER TABLE chats ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN extra TEXT NOT NULL DEFAULT '{}';
ALTER TABLE messages ADD COLUMN sender_jid TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN raw BLOB;
CREATE INDEX idx_messages_sender ON messages (sender_id);
CREATE TABLE receipts (
	message_id   TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
	person_id    TEXT NOT NULL,
	delivered_at TEXT NOT NULL DEFAULT '',
	read_at      TEXT NOT NULL DEFAULT '',
	played_at    TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (message_id, person_id)
);
`

func readExtra(raw string, into any) {
	if raw != "" && raw != "{}" {
		_ = json.Unmarshal([]byte(raw), into)
	}
}

func writeExtra(from any) string {
	raw, err := json.Marshal(from)
	if err != nil {
		return "{}"
	}
	return string(raw)
}

func (s *AccountStore) write(do func(tx *sql.Tx) error) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.db == nil {
		return errors.New("store: database closed")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := do(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// History is one piece of what the phone hands over after linking.
type History struct {
	Chats    []domain.ChatSummary
	Messages []domain.MessageRecord
	Receipts []Receipt
}

// AddHistory takes in old chats and messages. What is here already is newer and stays as it is.
func (s *AccountStore) AddHistory(h History) error {
	err := s.write(func(tx *sql.Tx) error {
		add, err := tx.Prepare(`
INSERT INTO chats (id, account_id, title, is_group, is_self_chat, avatar_color, avatar_url, unread_count,
	is_pinned, is_archived, is_muted, muted_until, last_activity_at, extra, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO NOTHING;`)
		if err != nil {
			return err
		}
		defer add.Close()
		for _, c := range h.Chats {
			now := nowISO()
			if _, err := add.Exec(c.ID, s.accountID, c.Title, boolToInt(c.IsGroup), boolToInt(c.IsSelfChat), c.AvatarColor,
				c.AvatarURL, c.UnreadCount, boolToInt(c.IsPinned), boolToInt(c.IsArchived), boolToInt(c.IsMuted), c.MutedUntil,
				"", writeExtra(c.ChatExtra), now, now); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}

	fresh := make([]domain.MessageRecord, 0, len(h.Messages))
	room, back := map[string]int{}, map[string]string{}
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	for _, m := range h.Messages {
		if s.HasMessage(m.ID) {
			continue
		}
		if at := back[m.ChatID]; at == "" || m.CreatedAt < at {
			back[m.ChatID] = m.CreatedAt
		}
		// Every piece says how many are unread in all, and counts them from its own newest. Of one that goes further
		// back than an earlier piece, only as many can be unread as aren't here yet.
		if at := s.oldest[m.ChatID]; !m.FromMe && m.Status != domain.MessageStatusRead && m.CreatedAt < at {
			n, known := room[m.ChatID]
			if !known {
				if err := s.db.QueryRow(`SELECT unread_count - (SELECT COUNT(*) FROM messages m
					WHERE m.chat_id = chats.id AND m.from_me = 0 AND m.status != 'read') FROM chats WHERE id = ?;`, m.ChatID).Scan(&n); err != nil {
					return err
				}
			}
			if n <= 0 {
				m.Status = domain.MessageStatusRead
			}
			room[m.ChatID] = n - 1
		}
		fresh = append(fresh, m)
	}
	// It comes the newest first, and the order it is written in counts
	slices.Reverse(fresh)
	for len(fresh) > 0 {
		n := min(len(fresh), 500)
		if err := s.UpsertMessagesBatch(fresh[:n]); err != nil {
			return err
		}
		fresh = fresh[n:]
	}
	if s.oldest == nil {
		s.oldest = map[string]string{}
	}
	for chat, at := range back {
		if was := s.oldest[chat]; was == "" || at < was {
			s.oldest[chat] = at
		}
	}

	return s.write(func(tx *sql.Tx) error {
		for _, r := range h.Receipts {
			if err := putReceipt(tx, r); err != nil {
				return err
			}
		}
		for _, c := range h.Chats {
			at := normalizeTimestamp(c.LastActivityAt)
			if at == "" {
				at = nowISO()
			}
			if _, err := tx.Exec(`UPDATE chats SET last_activity_at = ?, is_new = (is_group = 0 AND is_self_chat = 0)
				WHERE id = ? AND last_message_id IS NULL;`, at, c.ID); err != nil {
				return err
			}
		}
		return nil
	})
}

// HasMessage reports whether a message is stored.
func (s *AccountStore) HasMessage(id string) bool {
	var one int
	return s.db.QueryRow("SELECT 1 FROM messages WHERE id = ?;", id).Scan(&one) == nil
}

// Lines are the messages of the program itself that say this.
func (s *AccountStore) Lines(body string) map[string]bool {
	out := map[string]bool{}
	rows, err := s.db.Query("SELECT id FROM messages WHERE kind = 'system' AND body = ?;", body)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			out[id] = true
		}
	}
	return out
}

// AddChat makes a chat that nothing is written in yet; one that exists stays as it is.
func (s *AccountStore) AddChat(c domain.ChatSummary, listed bool) error {
	return s.write(func(tx *sql.Tx) error {
		now := nowISO()
		at := normalizeTimestamp(c.LastActivityAt)
		if at == "" {
			at = now
		}
		_, err := tx.Exec(`
INSERT INTO chats (id, account_id, title, is_group, is_self_chat, avatar_color, avatar_url, last_activity_at, extra, is_new, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING;`,
			c.ID, s.accountID, c.Title, boolToInt(c.IsGroup), boolToInt(c.IsSelfChat), c.AvatarColor, c.AvatarURL, at,
			writeExtra(c.ChatExtra), boolToInt(!listed), now, now)
		return err
	})
}

// ChangeExtra changes what is kept beside a chat's own columns.
func (s *AccountStore) ChangeExtra(chatID string, change func(*domain.ChatExtra)) error {
	return s.write(func(tx *sql.Tx) error {
		var raw string
		if err := tx.QueryRow("SELECT extra FROM chats WHERE id = ?;", chatID).Scan(&raw); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		var extra domain.ChatExtra
		readExtra(raw, &extra)
		change(&extra)
		_, err := tx.Exec("UPDATE chats SET extra = ?, updated_at = ? WHERE id = ?;", writeExtra(extra), nowISO(), chatID)
		return err
	})
}

// EndPins lets go of the messages whose pin is over, and gives them back.
func (s *AccountStore) EndPins() (over []domain.MessageRecord, err error) {
	rows, err := s.db.Query("SELECT message_id FROM pins WHERE until <= ?;", nowISO())
	if err != nil {
		return nil, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if err := s.write(func(tx *sql.Tx) error {
			// Pinned again meanwhile?
			res, err := tx.Exec("DELETE FROM pins WHERE message_id = ? AND until <= ?;", id, nowISO())
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return nil
			}
			_, err = tx.Exec("UPDATE messages SET extra = json_remove(extra, '$.isPinned') WHERE id = ?;", id)
			return err
		}); err != nil {
			return over, err
		}
		if msg, err := s.GetMessage(id); err == nil {
			over = append(over, msg)
		}
	}
	return over, nil
}

// PinMessage pins one message for the chat until then ("" is without an end); the one pinned before gives way.
func (s *AccountStore) PinMessage(chatID, messageID string, pinned bool, until string) (changed []string, err error) {
	err = s.write(func(tx *sql.Tx) error {
		if _, err := tx.Exec("DELETE FROM pins WHERE message_id = ?;", messageID); err != nil {
			return err
		}
		if pinned && until != "" {
			if _, err := tx.Exec("INSERT INTO pins (message_id, until) VALUES (?, ?);", messageID, until); err != nil {
				return err
			}
		}
		if pinned {
			rows, err := tx.Query("SELECT id FROM messages WHERE chat_id = ? AND json_extract(extra, '$.isPinned') = 1;", chatID)
			if err != nil {
				return err
			}
			for rows.Next() {
				var id string
				if err := rows.Scan(&id); err != nil {
					rows.Close()
					return err
				}
				changed = append(changed, id)
			}
			rows.Close()
			if _, err := tx.Exec("DELETE FROM pins WHERE message_id != ? AND message_id IN (SELECT id FROM messages WHERE chat_id = ?);", messageID, chatID); err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE messages SET extra = json_remove(extra, '$.isPinned') WHERE chat_id = ? AND json_extract(extra, '$.isPinned') = 1;", chatID); err != nil {
				return err
			}
			changed = append(changed, messageID)
			_, err = tx.Exec("UPDATE messages SET extra = json_set(extra, '$.isPinned', json('true')) WHERE id = ? AND chat_id = ?;", messageID, chatID)
			return err
		}
		changed = append(changed, messageID)
		_, err := tx.Exec("UPDATE messages SET extra = json_remove(extra, '$.isPinned') WHERE id = ? AND chat_id = ?;", messageID, chatID)
		return err
	})
	return changed, err
}

// SetReaction is one person's reaction on a message; no emoji takes it away.
func (s *AccountStore) SetReaction(messageID string, r domain.Reaction) (domain.MessageRecord, error) {
	if !s.HasMessage(messageID) {
		return domain.MessageRecord{}, ErrNotFound
	}
	at := r.UpdatedAt
	if at == "" {
		at = nowISO()
	}
	err := s.write(func(tx *sql.Tx) error {
		if _, err := tx.Exec("DELETE FROM message_reactions WHERE message_id = ? AND sender_id = ?;", messageID, r.SenderID); err != nil {
			return err
		}
		if strings.TrimSpace(r.Emoji) == "" {
			return nil
		}
		_, err := tx.Exec("INSERT INTO message_reactions (message_id, sender_id, emoji, sender_name, from_me, updated_at) VALUES (?, ?, ?, ?, ?, ?);",
			messageID, r.SenderID, r.Emoji, r.SenderName, boolToInt(r.FromMe), at)
		return err
	})
	if err != nil {
		return domain.MessageRecord{}, err
	}
	return s.GetMessage(messageID)
}

// Unread is a message that its sender could be told was read.
type Unread struct{ ID, SenderJID string }

// UnreadIncoming lists what others wrote in a chat and nobody read yet, newest first.
func (s *AccountStore) UnreadIncoming(chatID string) ([]Unread, error) {
	rows, err := s.db.Query("SELECT id, sender_jid FROM messages WHERE chat_id = ? AND from_me = 0 AND status != 'read' ORDER BY created_at DESC LIMIT 200;", chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Unread
	for rows.Next() {
		var u Unread
		if err := rows.Scan(&u.ID, &u.SenderJID); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// KeepReads notes whose senders are still to be told that they were read.
func (s *AccountStore) KeepReads(chatID string, reads []Unread) error {
	if len(reads) == 0 {
		return nil
	}
	return s.write(func(tx *sql.Tx) error {
		for _, u := range reads {
			if _, err := tx.Exec("INSERT OR IGNORE INTO unsent_reads VALUES (?, ?, ?, ?);", u.ID, chatID, u.SenderJID, time.Now().Unix()); err != nil {
				return err
			}
		}
		return nil
	})
}

// UnsentReads are the ones to be told, by chat. After a week nobody waits for it any more.
func (s *AccountStore) UnsentReads() (map[string][]Unread, error) {
	rows, err := s.db.Query("SELECT chat_id, message_id, sender_jid FROM unsent_reads WHERE at > ? ORDER BY rowid;", time.Now().Add(-7*24*time.Hour).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]Unread{}
	for rows.Next() {
		var chat string
		var u Unread
		if err := rows.Scan(&chat, &u.ID, &u.SenderJID); err != nil {
			return nil, err
		}
		out[chat] = append(out[chat], u)
	}
	return out, rows.Err()
}

// DropReads forgets the ones that were told, and the ones too old for it.
func (s *AccountStore) DropReads(reads []Unread) error {
	return s.write(func(tx *sql.Tx) error {
		for _, u := range reads {
			if _, err := tx.Exec("DELETE FROM unsent_reads WHERE message_id = ?;", u.ID); err != nil {
				return err
			}
		}
		_, err := tx.Exec("DELETE FROM unsent_reads WHERE at <= ?;", time.Now().Add(-7*24*time.Hour).Unix())
		return err
	})
}

// Receipt says that somebody got, read or played a message.
type Receipt struct {
	MessageID, PersonID           string
	DeliveredAt, ReadAt, PlayedAt string
}

func putReceipt(tx *sql.Tx, r Receipt) error {
	_, err := tx.Exec(`
INSERT INTO receipts (message_id, person_id, delivered_at, read_at, played_at)
SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM messages WHERE id = ?)
ON CONFLICT(message_id, person_id) DO UPDATE SET
	delivered_at = CASE WHEN delivered_at = '' THEN excluded.delivered_at ELSE delivered_at END,
	read_at      = CASE WHEN read_at = '' THEN excluded.read_at ELSE read_at END,
	played_at    = CASE WHEN played_at = '' THEN excluded.played_at ELSE played_at END;`,
		r.MessageID, r.PersonID, r.DeliveredAt, r.ReadAt, r.PlayedAt, r.MessageID)
	return err
}

// AddReceipt keeps it and returns the message's status now. In a group that is
// what everybody has done, not the first one.
func (s *AccountStore) AddReceipt(chatID string, r Receipt) (domain.MessageStatus, error) {
	msg, err := s.GetMessage(r.MessageID)
	if err != nil {
		return "", err
	}
	if !msg.FromMe || msg.ChatID != chatID {
		return "", ErrNotFound
	}
	if err := s.write(func(tx *sql.Tx) error { return putReceipt(tx, r) }); err != nil {
		return "", err
	}
	var others, got, read int
	_ = s.db.QueryRow("SELECT COUNT(*) FROM chat_participants WHERE chat_id = ? AND id != 'me';", chatID).Scan(&others)
	if err := s.db.QueryRow("SELECT COUNT(*), COALESCE(SUM(read_at != '' OR played_at != ''), 0) FROM receipts WHERE message_id = ?;", r.MessageID).Scan(&got, &read); err != nil {
		return "", err
	}
	others = max(others, 1)
	status := domain.MessageStatusSent
	if read >= others {
		status = domain.MessageStatusRead
	} else if got >= others {
		status = domain.MessageStatusDelivered
	}
	if err := s.UpdateMessageStatus(chatID, r.MessageID, status); err != nil {
		return "", err
	}
	if r.PlayedAt != "" {
		var played int
		_ = s.db.QueryRow("SELECT COUNT(*) FROM receipts WHERE message_id = ? AND played_at != '';", r.MessageID).Scan(&played)
		if played >= others {
			if _, err := s.SetListened(chatID, r.MessageID); err != nil {
				return "", err
			}
		}
	}
	now, err := s.GetMessage(r.MessageID)
	return now.Status, err
}

// SetListened marks a voice message as played: by everybody it went to, or by me.
// It tells whether that is new.
func (s *AccountStore) SetListened(chatID, messageID string) (bool, error) {
	var n int64
	err := s.write(func(tx *sql.Tx) error {
		res, err := tx.Exec(`UPDATE messages SET voice_note_json = json_set(voice_note_json, '$.listened', json('true'))
			WHERE id = ? AND chat_id = ? AND voice_note_json IS NOT NULL AND json_extract(voice_note_json, '$.listened') IS NOT 1;`, messageID, chatID)
		if err == nil {
			n, err = res.RowsAffected()
		}
		return err
	})
	return n > 0, err
}

// MessageInfo says who got a message, and when.
func (s *AccountStore) MessageInfo(chatID, messageID string) (domain.MessageInfo, error) {
	msg, err := s.GetMessage(messageID)
	if err != nil {
		return domain.MessageInfo{}, err
	}
	if msg.ChatID != chatID {
		return domain.MessageInfo{}, ErrNotFound
	}
	info := domain.MessageInfo{SentAt: msg.CreatedAt}
	var group bool
	_ = s.db.QueryRow("SELECT is_group FROM chats WHERE id = ?;", chatID).Scan(&group)
	if !group {
		err := s.db.QueryRow("SELECT delivered_at, read_at, played_at FROM receipts WHERE message_id = ? LIMIT 1;", messageID).
			Scan(&info.DeliveredAt, &info.ReadAt, &info.PlayedAt)
		if errors.Is(err, sql.ErrNoRows) {
			err = nil
		}
		return info, err
	}
	rows, err := s.db.Query(`
SELECT p.id, p.display_name, COALESCE(r.delivered_at, ''), COALESCE(r.read_at, '')
FROM chat_participants p LEFT JOIN receipts r ON r.message_id = ? AND r.person_id = p.id
WHERE p.chat_id = ? AND p.id != 'me' ORDER BY r.read_at DESC, p.display_name;`, messageID, chatID)
	if err != nil {
		return info, err
	}
	defer rows.Close()
	for rows.Next() {
		var p domain.MessageInfoPerson
		if err := rows.Scan(&p.ID, &p.Name, &p.DeliveredAt, &p.ReadAt); err != nil {
			return info, err
		}
		info.People = append(info.People, p)
	}
	return info, rows.Err()
}

// File is what has to be known to hand out a message's file.
type File struct {
	SHA256, Mime, Name string
	Raw                []byte
}

// MessageFile finds the file of a message.
func (s *AccountStore) MessageFile(messageID string) (File, error) {
	var f File
	var sha, media, voice, extra sql.NullString
	err := s.db.QueryRow("SELECT media_sha256, media_json, voice_note_json, raw, extra FROM messages WHERE id = ? AND deleted_scope IS NULL;", messageID).
		Scan(&sha, &media, &voice, &f.Raw, &extra)
	if errors.Is(err, sql.ErrNoRows) {
		return s.statusFile(messageID)
	}
	if err == nil && !media.Valid && !voice.Valid {
		// The picture of a link
		var more domain.MessageExtra
		readExtra(extra.String, &more)
		if more.Link != nil && more.Link.FullURL != "" {
			f.SHA256, f.Mime = sha.String, "image/jpeg"
			return f, nil
		}
		return f, ErrNotFound
	}
	if err != nil {
		return f, err
	}
	f.SHA256 = sha.String
	var m domain.MediaAttachment
	readExtra(media.String, &m)
	readExtra(voice.String, &m)
	f.Mime, f.Name = m.MimeType, m.FileName
	return f, nil
}

// Preview is the small picture that came inside a message; empty when there was none.
func (s *AccountStore) Preview(messageID string) string {
	var raw sql.NullString
	_ = s.db.QueryRow("SELECT media_json FROM messages WHERE id = ? AND deleted_scope IS NULL;", messageID).Scan(&raw)
	var m domain.MediaAttachment
	readExtra(raw.String, &m)
	if m.PreviewURL != "" {
		return m.PreviewURL
	}
	return m.ThumbURL
}

// Nameless lists the people who are only a number so far, those with a chat first.
func (s *AccountStore) Nameless() ([]string, error) {
	return s.ids(`SELECT id FROM (
		SELECT id, 0 AS later FROM chats WHERE is_group = 0 AND is_self_chat = 0 AND (title GLOB '+[0-9]*' OR title = 'Somebody on WhatsApp')
		UNION ALL SELECT DISTINCT sender_id, 1 FROM messages WHERE from_me = 0 AND (sender_name GLOB '+[0-9]*' OR sender_name = 'Somebody on WhatsApp')
	) GROUP BY id ORDER BY min(later), id;`)
}

// SetFile notes under which hash a message's file is kept.
func (s *AccountStore) SetFile(messageID, sha256 string) error {
	return s.write(func(tx *sql.Tx) error { return setFile(tx, messageID, sha256) })
}

func setFile(tx *sql.Tx, messageID, sha256 string) error {
	var has int64
	for _, q := range []string{
		"UPDATE messages SET media_sha256 = ? WHERE id = ? AND deleted_scope IS NULL;",
		"UPDATE statuses SET sha256 = ? WHERE id = ?;",
		"UPDATE channel_posts SET sha256 = ? WHERE id = ?;",
	} {
		res, err := tx.Exec(q, sha256, messageID)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		has += n
	}
	if sha256 != "" {
		if _, err := tx.Exec("DELETE FROM small_files WHERE message_id = ?;", messageID); err != nil {
			return err
		}
	}
	if has > 0 || sha256 == "" {
		return nil
	}
	// Deleted while its file was on the way
	_, err := tx.Exec("INSERT OR IGNORE INTO leaving_files (sha256) VALUES (?);", sha256)
	return err
}

// leaving notes the files of messages that are being deleted.
func leaving(tx *sql.Tx, where string, args ...any) error {
	return leavingFrom(tx, "media_sha256", "messages", where, args...)
}

func leavingFrom(tx *sql.Tx, column, table, where string, args ...any) error {
	_, err := tx.Exec("INSERT OR IGNORE INTO leaving_files (sha256) SELECT DISTINCT "+column+" FROM "+table+" WHERE "+column+" != '' AND ("+where+");", args...)
	return err
}

// Leave puts a file on the list of those that go unless something has them.
func (s *AccountStore) Leave(sha256 string) error {
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT OR IGNORE INTO leaving_files (sha256) VALUES (?);", sha256)
		return err
	})
}

// LeavingFiles are the files of deleted messages that nothing else has. One that is still used somewhere is off the list.
func (s *AccountStore) LeavingFiles() (files []string, err error) {
	// Mostly there is nothing, and then nobody has to wait
	if all, err := s.ids("SELECT sha256 FROM leaving_files LIMIT 1;"); err != nil || len(all) == 0 {
		return nil, err
	}
	err = s.write(func(tx *sql.Tx) error {
		all, err := shas(tx, "SELECT sha256 FROM leaving_files WHERE ? = '';", "")
		if err != nil {
			return err
		}
		if files, err = unused(tx, all); err != nil {
			return err
		}
		free := make(map[string]bool, len(files))
		for _, f := range files {
			free[f] = true
		}
		for _, f := range all {
			if free[f] {
				continue
			}
			if _, err := tx.Exec("DELETE FROM leaving_files WHERE sha256 = ?;", f); err != nil {
				return err
			}
		}
		return nil
	})
	return files, err
}

// FileLeft is for when a file is off the disk.
func (s *AccountStore) FileLeft(sha256 string) error {
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("DELETE FROM leaving_files WHERE sha256 = ?;", sha256)
		return err
	})
}

// Raw is a message as WhatsApp sent it; nil when it wasn't kept.
func (s *AccountStore) Raw(messageID string) []byte {
	var raw []byte
	_ = s.db.QueryRow("SELECT raw FROM messages WHERE id = ?;", messageID).Scan(&raw)
	return raw
}

// SetMedia gives a message another file, with its hash if it is here already. The old one goes. The words stay as they are.
func (s *AccountStore) SetMedia(messageID string, media domain.MediaAttachment, raw []byte, sha256 string) error {
	return s.write(func(tx *sql.Tx) error {
		if err := leaving(tx, "id = ? AND media_sha256 != ?", messageID, sha256); err != nil {
			return err
		}
		q := "DELETE FROM small_files WHERE message_id = ?;"
		if sha256 == "" {
			q = "INSERT OR IGNORE INTO small_files (message_id, media, raw) SELECT id, media_json, raw FROM messages WHERE id = ? AND raw IS NOT NULL AND media_json IS NOT NULL AND deleted_scope IS NULL;"
		}
		if _, err := tx.Exec(q, messageID); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE messages SET media_json = json_set(media_json, '$.mimeType', ?, '$.sizeBytes', ?, '$.width', ?, '$.height', ?, '$.fullUrl', ?),
			raw = ?, media_sha256 = NULLIF(?, '') WHERE id = ? AND deleted_scope IS NULL;`,
			media.MimeType, media.SizeBytes, media.Width, media.Height, media.FullURL, raw, sha256, messageID)
		return err
	})
}

// BackToSmall gives a message its small file again: the sharp one, which raw leads to, can't be had.
func (s *AccountStore) BackToSmall(messageID string, raw []byte) bool {
	back := false
	err := s.write(func(tx *sql.Tx) error {
		res, err := tx.Exec(`UPDATE messages SET (media_json, raw) = (SELECT media, raw FROM small_files WHERE message_id = ?1)
			WHERE id = ?1 AND raw IS ?2 AND deleted_scope IS NULL AND EXISTS (SELECT 1 FROM small_files WHERE message_id = ?1);`, messageID, raw)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		back = n > 0
		_, err = tx.Exec("DELETE FROM small_files WHERE message_id = ?;", messageID)
		return err
	})
	return err == nil && back
}

// SetFileOf is SetFile for a file that was loaded with raw. When the message has another file by now, this one goes.
func (s *AccountStore) SetFileOf(messageID, sha256 string, raw []byte) error {
	other := false
	err := s.write(func(tx *sql.Tx) error {
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM messages WHERE id = ? AND deleted_scope IS NULL AND raw IS NOT ?);", messageID, raw).Scan(&other); err != nil {
			return err
		}
		if other {
			_, err := tx.Exec("INSERT OR IGNORE INTO leaving_files (sha256) VALUES (?);", sha256)
			return err
		}
		return setFile(tx, messageID, sha256)
	})
	return err
}

// Copy is a sharper copy as it came.
type Copy struct {
	domain.MessageRecord
	Raw       []byte `json:"rawMessage"`
	SenderJID string `json:"senderJid"`
	CopyOf    string `json:"copyOf"`
	Sharper   bool   `json:"sharper"`
}

// PutCopy keeps a copy until it is in its message.
func (s *AccountStore) PutCopy(msg domain.MessageRecord) error {
	about, err := json.Marshal(Copy{MessageRecord: msg, Raw: msg.Raw, SenderJID: msg.SenderJID, CopyOf: msg.CopyOf, Sharper: msg.Sharper})
	if err != nil {
		return err
	}
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO copies (id, message_id, copy) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING;", msg.ID, msg.CopyOf, string(about))
		return err
	})
}

// DropCopy forgets it.
func (s *AccountStore) DropCopy(id string) error {
	if all, err := s.ids("SELECT id FROM copies WHERE id = ?;", id); err == nil && len(all) == 0 {
		return nil
	}
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("DELETE FROM copies WHERE id = ?;", id)
		return err
	})
}

// MissedCopy notes that WhatsApp doesn't have the file of a copy. After a few times it is given up.
func (s *AccountStore) MissedCopy(id string) error {
	return s.write(func(tx *sql.Tx) error {
		if _, err := tx.Exec("UPDATE copies SET tries = tries + 1 WHERE id = ?;", id); err != nil {
			return err
		}
		_, err := tx.Exec("DELETE FROM copies WHERE id = ? AND tries >= 4;", id)
		return err
	})
}

// Copies are those of one message, or with "" all that wait.
func (s *AccountStore) Copies(messageID string) (out []domain.MessageRecord, err error) {
	q, of := "SELECT copy FROM copies ORDER BY rowid;", []any{}
	if messageID != "" {
		q, of = "SELECT copy FROM copies WHERE message_id = ? ORDER BY rowid;", []any{messageID}
	}
	all, err := s.ids(q, of...)
	for _, one := range all {
		var c Copy
		if json.Unmarshal([]byte(one), &c) != nil {
			continue
		}
		msg := c.MessageRecord
		msg.Raw, msg.SenderJID, msg.CopyOf, msg.Sharper = c.Raw, c.SenderJID, c.CopyOf, c.Sharper
		out = append(out, msg)
	}
	return out, err
}

// SetRaw keeps a message as it went out.
func (s *AccountStore) SetRaw(messageID string, raw []byte) error {
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE messages SET raw = ? WHERE id = ?;", raw, messageID)
		return err
	})
}

// SetMentions keeps whom a changed message names.
func (s *AccountStore) SetMentions(messageID string, mentions []domain.Mention) error {
	return s.write(func(tx *sql.Tx) error {
		var raw string
		if err := tx.QueryRow("SELECT extra FROM messages WHERE id = ?;", messageID).Scan(&raw); err != nil {
			return err
		}
		var e domain.MessageExtra
		readExtra(raw, &e)
		e.Mentions = mentions
		_, err := tx.Exec("UPDATE messages SET extra = ? WHERE id = ?;", writeExtra(e), messageID)
		return err
	})
}

// Fail notes that a message wasn't sent.
func (s *AccountStore) Fail(messageID string) error {
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE messages SET status = 'failed' WHERE id = ? AND status = 'sending';", messageID)
		return err
	})
}

const nobodyOnline = "UPDATE chats SET presence = 'offline' WHERE presence IN ('online', 'typing', 'recording');"

// NobodyOnline is for when the connection goes: nobody tells any more who leaves.
func (s *AccountStore) NobodyOnline() error {
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec(nobodyOnline)
		return err
	})
}

// FailUnsent is for the start: what was on its way when the program ended didn't arrive, and who
// was online then needn't be now.
func (s *AccountStore) FailUnsent() error {
	return s.write(func(tx *sql.Tx) error {
		if _, err := tx.Exec(nobodyOnline); err != nil {
			return err
		}
		_, err := tx.Exec("UPDATE messages SET status = 'failed' WHERE status = 'sending';")
		return err
	})
}

// Mend puts right what earlier versions stored: chats that have messages but show no last one,
// and messages to oneself that wait for an answer nobody gives.
func (s *AccountStore) Mend() error {
	return s.write(func(tx *sql.Tx) error {
		if _, err := tx.Exec(`UPDATE messages SET status = 'read' WHERE from_me = 1 AND status IN ('sent', 'delivered')
			AND chat_id IN (SELECT id FROM chats WHERE is_self_chat = 1);`); err != nil {
			return err
		}
		// Listened to before Lanner showed that
		if _, err := tx.Exec(`UPDATE messages SET voice_note_json = json_set(voice_note_json, '$.listened', json('true'))
			WHERE from_me = 1 AND voice_note_json IS NOT NULL AND json_extract(voice_note_json, '$.listened') IS NOT 1
			AND id IN (SELECT r.message_id FROM receipts r WHERE r.played_at != '' GROUP BY r.message_id HAVING COUNT(*) >=
				max(1, (SELECT COUNT(*) FROM chat_participants p WHERE p.chat_id = messages.chat_id AND p.id != 'me')));`); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE chats SET last_message_id =
			(SELECT id FROM messages WHERE chat_id = chats.id ORDER BY created_at DESC, rowid DESC LIMIT 1)
			WHERE last_message_id IS NULL;`)
		return err
	})
}

// Clear takes all messages of a chat away.
func (s *AccountStore) Clear(chatID string) error { return s.ClearUntil(chatID, "") }

// ClearUntil takes away what was written until then; "" is everything.
func (s *AccountStore) ClearUntil(chatID, at string) error {
	return s.write(func(tx *sql.Tx) error { return clearUntil(tx, chatID, at) })
}

func clearUntil(tx *sql.Tx, chatID, at string) error {
	if err := leaving(tx, "chat_id = ?1 AND (?2 = '' OR created_at <= ?2)", chatID, at); err != nil {
		return err
	}
	if _, err := tx.Exec(`WITH gone AS (SELECT id FROM messages WHERE chat_id = ?1 AND (?2 = '' OR created_at <= ?2))
		DELETE FROM copies WHERE id IN gone OR message_id IN gone;`, chatID, at); err != nil {
		return err
	}
	if _, err := tx.Exec("DELETE FROM messages WHERE chat_id = ?1 AND (?2 = '' OR created_at <= ?2);", chatID, at); err != nil {
		return err
	}
	_, err := tx.Exec(`UPDATE chats SET unread_count = `+stillUnread+`,
		last_message_id = (SELECT id FROM messages WHERE chat_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1) WHERE id = ?1;`, chatID)
	return err
}

// DeleteChat takes a chat away with everything in it.
func (s *AccountStore) DeleteChat(chatID string) error {
	_, err := s.DeleteChatUntil(chatID, "")
	return err
}

// DeleteChatUntil takes away what was written until then, and the chat with it if nothing newer is there.
func (s *AccountStore) DeleteChatUntil(chatID, at string) (gone bool, err error) {
	err = s.write(func(tx *sql.Tx) error {
		if err := clearUntil(tx, chatID, at); err != nil {
			return err
		}
		res, err := tx.Exec("DELETE FROM chats WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM messages WHERE chat_id = ?1);", chatID)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		gone = n > 0
		return nil
	})
	return gone, err
}

// MoveChat puts a chat under another address: WhatsApp has two for the same person,
// and sometimes the second one becomes known later.
func (s *AccountStore) MoveChat(from string, to domain.ChatSummary) error {
	// One without a word in it stays out of the list, and an old one keeps its date
	old, err := s.GetChat(from)
	if err != nil {
		return err
	}
	to.LastActivityAt = old.LastActivityAt
	archived := "chats.is_archived AND o.is_archived"
	if !s.HasChat(to.ID) {
		archived = "o.is_archived" // it has no word of its own yet
	}
	if err := s.AddChat(to, !old.IsNew); err != nil {
		return err
	}
	extra := together(to.ChatExtra, old.ChatExtra)
	if now, err := s.GetChat(to.ID); err == nil {
		extra = together(now.ChatExtra, old.ChatExtra)
	}
	return s.write(func(tx *sql.Tx) error {
		if _, err := tx.Exec("UPDATE chats SET extra = ? WHERE id = ?;", writeExtra(extra), to.ID); err != nil {
			return err
		}
		for _, q := range []string{
			"UPDATE messages SET chat_id = ?2 WHERE chat_id = ?1;",
			"UPDATE unsent_reads SET chat_id = ?2 WHERE chat_id = ?1;",
			// Its own word comes first, what it doesn't know comes from the old one
			`UPDATE chats SET (draft_text, is_pinned, is_archived, is_muted, muted_until) =
				(SELECT iif(chats.draft_text = '', o.draft_text, chats.draft_text), max(chats.is_pinned, o.is_pinned),
					iif(chats.is_new, o.is_archived, ` + archived + `), max(chats.is_muted, o.is_muted),
					iif((chats.is_muted AND chats.muted_until IS NULL) OR (o.is_muted AND o.muted_until IS NULL), NULL,
						nullif(max(iif(chats.is_muted, chats.muted_until, ''), iif(o.is_muted, o.muted_until, '')), ''))
				FROM chats o WHERE o.id = ?1)
				WHERE id = ?2 AND EXISTS (SELECT 1 FROM chats WHERE id = ?1);`,
			"UPDATE messages SET sender_id = ?2 WHERE sender_id = ?1;",
			"UPDATE copies SET copy = json_set(copy, '$.chatId', ?2) WHERE json_extract(copy, '$.chatId') = ?1;",
			"UPDATE copies SET copy = json_set(copy, '$.senderId', ?2) WHERE json_extract(copy, '$.senderId') = ?1;",
			"UPDATE OR REPLACE message_reactions SET sender_id = ?2 WHERE sender_id = ?1;",
			"UPDATE OR REPLACE receipts SET person_id = ?2 WHERE person_id = ?1;",
			`UPDATE chats SET unread_count = unread_count + COALESCE((SELECT unread_count FROM chats WHERE id = ?1), 0) WHERE id = ?2;`,
			`UPDATE chats SET (last_message_id, last_activity_at) =
				(SELECT id, created_at FROM messages WHERE chat_id = ?2 ORDER BY created_at DESC, rowid DESC LIMIT 1)
				WHERE id = ?2 AND EXISTS (SELECT 1 FROM messages WHERE chat_id = ?2);`,
			"UPDATE chats SET is_new = 0 WHERE id = ?2 AND EXISTS (SELECT 1 FROM messages WHERE chat_id = ?2) AND ?1 != '';",
			"DELETE FROM chats WHERE id = ?1 AND ?2 != '';",
		} {
			if _, err := tx.Exec(q, from, to.ID); err != nil {
				return err
			}
		}
		return nil
	})
}

// together adds what is kept about a chat under its old address.
func together(now, old domain.ChatExtra) domain.ChatExtra {
	now.MarkedUnread = now.MarkedUnread || old.MarkedUnread
	now.IsFavorite = now.IsFavorite || old.IsFavorite
	now.IsBlocked = now.IsBlocked || old.IsBlocked
	for _, l := range old.Labels {
		if !slices.Contains(now.Labels, l) {
			now.Labels = append(now.Labels, l)
		}
	}
	if now.VoiceSpeed == 0 {
		now.VoiceSpeed = old.VoiceSpeed
	}
	if now.DisappearAfter == 0 {
		now.DisappearAfter = old.DisappearAfter
	}
	return now
}

// PutGroups takes over names, members and rules of groups. The rest of the chat stays.
func (s *AccountStore) PutGroups(groups []domain.ChatDetails) error {
	// All of them come with every connection: a few at a time, so that a message being sent gets in between
	for part := range slices.Chunk(groups, 10) {
		if err := s.write(func(tx *sql.Tx) error { return s.putGroups(tx, part) }); err != nil {
			return err
		}
	}
	return nil
}

func (s *AccountStore) putGroups(tx *sql.Tx, groups []domain.ChatDetails) error {
	for _, g := range groups {
		now := nowISO()
		created := normalizeTimestamp(g.CreatedAt)
		if created == "" {
			created = now
		}
		if _, err := tx.Exec(`
INSERT INTO chats (id, account_id, title, is_group, avatar_color, avatar_url, last_activity_at, description, created_at, updated_at)
VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, created_at = excluded.created_at,
	is_group = 1, is_new = 0;`,
			g.ID, s.accountID, g.Title, g.AvatarColor, g.AvatarURL, created, g.Description, created, now); err != nil {
			return err
		}
		var raw string
		if err := tx.QueryRow("SELECT extra FROM chats WHERE id = ?;", g.ID).Scan(&raw); err != nil {
			return err
		}
		var extra domain.ChatExtra
		readExtra(raw, &extra)
		extra.Community, extra.AdminsOnly, extra.Rules, extra.HasLeft = g.Community, g.AdminsOnly, g.Rules, false
		if _, err := tx.Exec("UPDATE chats SET extra = ? WHERE id = ?;", writeExtra(extra), g.ID); err != nil {
			return err
		}
		if same, err := sameMembers(tx, g); err != nil || same {
			if err != nil {
				return err
			}
			continue
		}
		if _, err := tx.Exec("DELETE FROM chat_participants WHERE chat_id = ?;", g.ID); err != nil {
			return err
		}
		for _, p := range g.Participants {
			if _, err := tx.Exec(`INSERT OR REPLACE INTO chat_participants (chat_id, id, display_name, phone_number, avatar_color, avatar_url, role)
					VALUES (?, ?, ?, ?, ?, ?, ?);`, g.ID, p.ID, p.DisplayName, p.PhoneNumber, p.AvatarColor, p.AvatarURL, p.Role); err != nil {
				return err
			}
		}
	}
	return nil
}

func sameMembers(tx *sql.Tx, g domain.ChatDetails) (bool, error) {
	rows, err := tx.Query("SELECT id, display_name, phone_number, avatar_color, avatar_url, role FROM chat_participants WHERE chat_id = ?;", g.ID)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	here := map[string][5]string{}
	for rows.Next() {
		var id string
		var v [5]string
		if err := rows.Scan(&id, &v[0], &v[1], &v[2], &v[3], &v[4]); err != nil {
			return false, err
		}
		here[id] = v
	}
	if err := rows.Err(); err != nil || len(here) != len(g.Participants) {
		return false, err
	}
	for _, p := range g.Participants {
		if v, ok := here[p.ID]; !ok || v != [5]string{p.DisplayName, p.PhoneNumber, p.AvatarColor, p.AvatarURL, string(p.Role)} {
			return false, nil
		}
	}
	return true, nil
}

// ids runs a query that gives one text a row.
func (s *AccountStore) ids(query string, args ...any) ([]string, error) {
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// ChatIDs lists the chats; groups only, or people only.
func (s *AccountStore) ChatIDs(groups bool) ([]string, error) {
	return s.ids("SELECT id FROM chats WHERE is_group = ?;", boolToInt(groups))
}

// People lists everybody who is named somewhere.
func (s *AccountStore) People() ([]string, error) {
	return s.ids(`SELECT id FROM chats WHERE is_group = 0 AND is_self_chat = 0
		UNION SELECT DISTINCT sender_id FROM messages WHERE from_me = 0
		UNION SELECT DISTINCT id FROM chat_participants WHERE id != 'me';`)
}

// NameSelf calls the chat with yourself as you are called, and gives it your picture. It gives back the chats that changed.
func (s *AccountStore) NameSelf(name, avatarURL string) ([]string, error) {
	title := "You"
	if name = strings.TrimSpace(name); name != "" {
		title = name + " (You)"
	}
	changed, err := s.ids(`SELECT id FROM chats WHERE is_self_chat = 1 AND (title != ? OR avatar_url != ?);`, title, avatarURL)
	if err != nil || len(changed) == 0 {
		return nil, err
	}
	return changed, s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE chats SET title = ?, avatar_url = ? WHERE is_self_chat = 1;", title, avatarURL)
		return err
	})
}

// Rename takes over names: as chats, as senders and as members.
func (s *AccountStore) Rename(names map[string]string) error {
	const atOnce = 40
	for _, t := range []struct{ now, change string }{
		{"SELECT id, title FROM chats WHERE is_group = 0 AND is_self_chat = 0;",
			"UPDATE chats SET title = ?1 WHERE id = ?2 AND is_group = 0 AND is_self_chat = 0 AND title != ?1;"},
		{"SELECT DISTINCT sender_id, sender_name FROM messages WHERE from_me = 0;",
			"UPDATE messages SET sender_name = ?1 WHERE sender_id = ?2 AND from_me = 0 AND sender_name != ?1;"},
		{"SELECT DISTINCT id, display_name FROM chat_participants;",
			"UPDATE chat_participants SET display_name = ?1 WHERE id = ?2 AND display_name != ?1;"},
	} {
		var ids []string
		if len(names) <= atOnce {
			for id := range names {
				ids = append(ids, id)
			}
		} else {
			// Thousands of names come with every connection, and hardly one is new. Looking doesn't hold up writing
			old, err := s.renamed(t.now, names)
			if err != nil {
				return err
			}
			ids = old
		}
		// A few at a time: a message that is being sent gets in between
		for part := range slices.Chunk(ids, atOnce) {
			err := s.write(func(tx *sql.Tx) error {
				for _, id := range part {
					if names[id] == "" {
						continue
					}
					if _, err := tx.Exec(t.change, names[id], id); err != nil {
						return err
					}
				}
				return nil
			})
			if err != nil {
				return err
			}
		}
	}
	return nil
}

// renamed are those whose name here isn't the one in names.
func (s *AccountStore) renamed(query string, names map[string]string) ([]string, error) {
	s.writeMu.Lock()
	db := s.db
	s.writeMu.Unlock()
	if db == nil {
		return nil, errors.New("store: database closed")
	}
	rows, err := db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	old := map[string]bool{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		if now := names[id]; now != "" && now != name {
			old[id] = true
		}
	}
	return slices.Collect(maps.Keys(old)), rows.Err()
}

// SetPlace takes over what another device set on a chat.
func (s *AccountStore) SetPlace(chatID string, pinned, archived, muted bool, mutedUntil *string) error {
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE chats SET is_pinned = ?, is_archived = ?, is_muted = ?, muted_until = ? WHERE id = ?;",
			boolToInt(pinned), boolToInt(archived), boolToInt(muted), mutedUntil, chatID)
		return err
	})
}

// SetPhone notes the number behind a chat with one person.
func (s *AccountStore) SetPhone(chatID, phone string) error {
	return s.write(func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE chats SET phone_number = ? WHERE id = ?;", phone, chatID)
		return err
	})
}

// Sticker is a sticker message, with what is needed to load and compare it.
type Sticker struct {
	ID, SHA256, CreatedAt string
	FromMe                bool
	Raw                   []byte
	Media                 domain.MediaAttachment
}

// Stickers lists every sticker message, the newest first.
func (s *AccountStore) Stickers() ([]Sticker, error) {
	rows, err := s.db.Query(`SELECT id, COALESCE(media_sha256, ''), created_at, from_me, raw, media_json FROM messages
		WHERE kind = 'sticker' AND deleted_scope IS NULL ORDER BY created_at DESC LIMIT 5000;`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Sticker
	for rows.Next() {
		var one Sticker
		var media sql.NullString
		if err := rows.Scan(&one.ID, &one.SHA256, &one.CreatedAt, &one.FromMe, &one.Raw, &media); err != nil {
			return nil, err
		}
		readExtra(media.String, &one.Media)
		out = append(out, one)
	}
	return out, rows.Err()
}

// SetStickerSounds writes down where the sounds of stickers are, by message.
func (s *AccountStore) SetStickerSounds(sounds map[string]string) error {
	return s.write(func(tx *sql.Tx) error {
		for id, address := range sounds {
			if _, err := tx.Exec("UPDATE messages SET media_json = json_set(media_json, '$.soundUrl', ?) WHERE id = ? AND media_json IS NOT NULL;", address, id); err != nil {
				return err
			}
		}
		return nil
	})
}

// GroupsWith lists the groups that somebody and this account are both in.
func (s *AccountStore) GroupsWith(personID string) ([]domain.PersonGroup, error) {
	rows, err := s.db.Query(`SELECT c.id, c.title, c.avatar_url FROM chat_participants p JOIN chats c ON c.id = p.chat_id
WHERE p.id = ? AND c.is_group = 1 AND EXISTS (SELECT 1 FROM chat_participants me WHERE me.chat_id = c.id AND me.id = 'me') AND COALESCE(json_extract(c.extra, '$.hasLeft'), 0) = 0
ORDER BY c.title COLLATE NOCASE;`, personID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.PersonGroup{}
	for rows.Next() {
		var g domain.PersonGroup
		if err := rows.Scan(&g.ID, &g.Title, &g.AvatarURL); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// SetAvatarURL gives a chat's picture another address, after it was changed.
func (s *AccountStore) SetAvatarURL(chatID, address string) error {
	_, err := s.db.Exec("UPDATE chats SET avatar_url = ? WHERE id = ?;", address, chatID)
	return err
}
