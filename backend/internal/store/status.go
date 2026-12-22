package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// StatusChat is the address every status is sent to.
const StatusChat = "status@broadcast"

// StatusLife is how long a status can be seen.
const StatusLife = 24 * time.Hour

// Statuses have a table of their own: they are never part of a chat, a search or a count.
const schemaStatus = `
CREATE TABLE IF NOT EXISTS statuses (
	id         TEXT PRIMARY KEY,
	person_id  TEXT NOT NULL,
	sender_jid TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	seen       INTEGER NOT NULL DEFAULT 0,
	sha256     TEXT NOT NULL DEFAULT '',
	post       TEXT NOT NULL,
	raw        BLOB
);`

func oldestStatus() string { return domain.FormatTimestamp(time.Now().Add(-StatusLife)) }

// AddStatus keeps a post; added is false for one that is too old or here already.
func (s *AccountStore) AddStatus(p domain.StatusPost, sha256 string) (added bool, err error) {
	if p.CreatedAt <= oldestStatus() {
		return false, nil
	}
	post, err := json.Marshal(p)
	if err != nil {
		return false, err
	}
	err = s.write(func(tx *sql.Tx) error {
		res, err := tx.Exec(`INSERT INTO statuses (id, person_id, sender_jid, created_at, seen, sha256, post, raw) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING;`,
			p.ID, p.SenderID, p.SenderJID, p.CreatedAt, p.Seen || p.FromMe, sha256, string(post), p.Raw)
		if err == nil {
			n, _ := res.RowsAffected()
			added = n > 0
		}
		return err
	})
	return added, err
}

const statusColumns = "SELECT post, sender_jid, seen, raw FROM statuses "

func readStatus(row interface{ Scan(...any) error }) (domain.StatusPost, error) {
	var p domain.StatusPost
	var post, jid string
	var seen bool
	var raw []byte
	if err := row.Scan(&post, &jid, &seen, &raw); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			err = ErrNotFound
		}
		return p, err
	}
	err := json.Unmarshal([]byte(post), &p)
	p.SenderJID, p.Seen, p.Raw = jid, seen, raw
	return p, err
}

// Statuses lists the posts that can still be seen, the oldest first.
func (s *AccountStore) Statuses() ([]domain.StatusPost, error) {
	rows, err := s.db.Query(statusColumns+"WHERE created_at > ? ORDER BY created_at, id;", oldestStatus())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.StatusPost
	for rows.Next() {
		p, err := readStatus(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Status gives one post.
func (s *AccountStore) Status(id string) (domain.StatusPost, error) {
	return readStatus(s.db.QueryRow(statusColumns+"WHERE id = ? AND created_at > ?;", id, oldestStatus()))
}

// SeeStatus notes that a post was watched; first is false when it was before.
func (s *AccountStore) SeeStatus(id string) (first bool, err error) {
	err = s.write(func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE statuses SET seen = 1 WHERE id = ? AND seen = 0;", id)
		if err == nil {
			n, _ := res.RowsAffected()
			first = n > 0
		}
		return err
	})
	return first, err
}

// StatusSeenBy notes who watched an own post.
func (s *AccountStore) StatusSeenBy(id string, who domain.StatusViewer) (first bool, err error) {
	err = s.write(func(tx *sql.Tx) error {
		p, err := readStatus(tx.QueryRow(statusColumns+"WHERE id = ?;", id))
		if errors.Is(err, ErrNotFound) || (err == nil && !p.FromMe) {
			return nil
		}
		if err != nil {
			return err
		}
		for _, v := range p.Viewers {
			if v.ID == who.ID {
				return nil
			}
		}
		p.Viewers = append(p.Viewers, who)
		post, err := json.Marshal(p)
		if err != nil {
			return err
		}
		first = true
		_, err = tx.Exec("UPDATE statuses SET post = ? WHERE id = ?;", string(post), id)
		return err
	})
	return first, err
}

// DropStatus takes a post away. With no id it takes all that are over.
// It returns the files that nothing else uses.
func (s *AccountStore) DropStatus(id string) (files []string, err error) {
	where, arg := "id = ?", id
	if id == "" {
		where, arg = "created_at <= ?", oldestStatus()
	}
	err = s.write(func(tx *sql.Tx) error {
		rows, err := tx.Query("SELECT DISTINCT sha256 FROM statuses WHERE sha256 != '' AND "+where+";", arg)
		if err != nil {
			return err
		}
		var all []string
		for rows.Next() {
			var f string
			if err := rows.Scan(&f); err != nil {
				rows.Close()
				return err
			}
			all = append(all, f)
		}
		rows.Close()
		if _, err := tx.Exec("DELETE FROM statuses WHERE "+where+";", arg); err != nil {
			return err
		}
		for _, f := range all {
			var used bool
			if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM messages WHERE media_sha256 = ?1) OR EXISTS(SELECT 1 FROM statuses WHERE sha256 = ?1);", f).Scan(&used); err != nil {
				return err
			}
			if !used {
				files = append(files, f)
			}
		}
		return nil
	})
	return files, err
}

func (s *AccountStore) statusFile(id string) (File, error) {
	p, err := s.Status(id)
	if err != nil {
		return File{}, err
	}
	f := File{Raw: p.Raw}
	switch {
	case p.Media != nil:
		f.Mime, f.Name = p.Media.MimeType, p.Media.FileName
	case p.VoiceNote != nil:
		f.Mime = p.VoiceNote.MimeType
	default:
		return File{}, ErrNotFound
	}
	err = s.db.QueryRow("SELECT sha256 FROM statuses WHERE id = ?;", id).Scan(&f.SHA256)
	return f, err
}
