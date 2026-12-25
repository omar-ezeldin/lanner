package store

import (
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// Channels have tables of their own, like statuses: they are never part of a chat, a search or a count.
const schemaChannels = `
CREATE TABLE IF NOT EXISTS channels (
	id        TEXT PRIMARY KEY,
	seen      INTEGER NOT NULL DEFAULT 0,
	followed  INTEGER NOT NULL DEFAULT 0,
	info      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS channel_posts (
	id         TEXT PRIMARY KEY,
	channel_id TEXT NOT NULL,
	server_id  INTEGER NOT NULL,
	sha256     TEXT NOT NULL DEFAULT '',
	post       TEXT NOT NULL,
	raw        BLOB
);
CREATE INDEX IF NOT EXISTS idx_channel_posts ON channel_posts(channel_id, server_id);`

// keepPosts is how many posts of one channel stay here; older ones are asked for again.
const keepPosts = 300

// PutChannels keeps the followed channels, all of them: one that isn't among them isn't followed any more.
func (s *AccountStore) PutChannels(all []domain.Channel) error {
	return s.write(func(tx *sql.Tx) error {
		if _, err := tx.Exec("UPDATE channels SET followed = 0;"); err != nil {
			return err
		}
		for _, c := range all {
			if err := putChannel(tx, c, true); err != nil {
				return err
			}
		}
		return nil
	})
}

func putChannel(tx *sql.Tx, c domain.Channel, followed bool) error {
	c.Last, c.Unread, c.Following = nil, 0, false
	if c.Followers == 0 {
		// Left out, not nobody: what was known stays
		if old, err := readChannel(tx.QueryRow(channelColumns+"WHERE id = ?;", c.ID)); err == nil {
			c.Followers = old.Followers
		}
	}
	info, err := json.Marshal(c)
	if err != nil {
		return err
	}
	_, err = tx.Exec("INSERT INTO channels (id, followed, info, seen) VALUES (?1,?2,?3, COALESCE((SELECT MAX(server_id) FROM channel_posts WHERE channel_id = ?1), 0)) ON CONFLICT(id) DO UPDATE SET followed = excluded.followed, info = excluded.info;", c.ID, followed, string(info))
	return err
}

// PutChannel keeps one channel that was looked at.
func (s *AccountStore) PutChannel(c domain.Channel) error {
	return s.write(func(tx *sql.Tx) error { return putChannel(tx, c, c.Following) })
}

const channelColumns = `SELECT info, followed,
	(SELECT COUNT(*) FROM channel_posts p WHERE p.channel_id = channels.id AND p.server_id > channels.seen),
	(SELECT post FROM channel_posts p WHERE p.channel_id = channels.id ORDER BY server_id DESC LIMIT 1) FROM channels `

func readChannel(row interface{ Scan(...any) error }) (domain.Channel, error) {
	var c domain.Channel
	var info string
	var last sql.NullString
	var followed bool
	var unread int
	if err := row.Scan(&info, &followed, &unread, &last); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			err = ErrNotFound
		}
		return c, err
	}
	if err := json.Unmarshal([]byte(info), &c); err != nil {
		return c, err
	}
	c.Following = followed
	if followed {
		c.Unread = unread
	}
	if last.Valid {
		c.Last = new(domain.ChannelPost)
		return c, json.Unmarshal([]byte(last.String), c.Last)
	}
	return c, nil
}

// Channels lists the followed ones.
func (s *AccountStore) Channels() ([]domain.Channel, error) {
	rows, err := s.db.Query(channelColumns + "WHERE followed = 1;")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.Channel{}
	for rows.Next() {
		c, err := readChannel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// Channel gives one, followed or only looked at.
func (s *AccountStore) Channel(id string) (domain.Channel, error) {
	return readChannel(s.db.QueryRow(channelColumns+"WHERE id = ?;", id))
}

// PutPosts keeps posts, newer words and counts over older ones. What you reacted stays: only this computer knows it.
// The first posts of a channel aren't news.
func (s *AccountStore) PutPosts(channelID string, posts []domain.ChannelPost) error {
	if len(posts) == 0 {
		return nil
	}
	return s.write(func(tx *sql.Tx) error {
		var had bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM channel_posts WHERE channel_id = ?);", channelID).Scan(&had); err != nil {
			return err
		}
		newest := 0
		for _, p := range posts {
			newest = max(newest, p.ServerID)
			var before string
			err := tx.QueryRow("SELECT post FROM channel_posts WHERE id = ?;", p.ID).Scan(&before)
			if err == nil {
				var old domain.ChannelPost
				_ = json.Unmarshal([]byte(before), &old)
				if p.MyReaction == "" {
					p.MyReaction = old.MyReaction
				}
				if p.Views == 0 {
					p.Views = old.Views
				}
				if p.Counts == nil {
					p.Counts = old.Counts
				}
			} else if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			post, err := json.Marshal(p)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(`INSERT INTO channel_posts (id, channel_id, server_id, post, raw) VALUES (?,?,?,?,?)
				ON CONFLICT(id) DO UPDATE SET post = excluded.post, raw = excluded.raw;`, p.ID, channelID, p.ServerID, string(post), p.Raw); err != nil {
				return err
			}
		}
		if !had {
			_, err := tx.Exec("UPDATE channels SET seen = MAX(seen, ?) WHERE id = ?;", newest, channelID)
			return err
		}
		return nil
	})
}

// Posts gives up to n posts before one (0: the newest), the oldest first.
func (s *AccountStore) Posts(channelID string, before, n int) ([]domain.ChannelPost, error) {
	rows, err := s.db.Query(`SELECT post FROM (SELECT post, server_id FROM channel_posts WHERE channel_id = ?1 AND (?2 = 0 OR server_id < ?2)
		ORDER BY server_id DESC LIMIT ?3) ORDER BY server_id;`, channelID, before, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.ChannelPost{}
	for rows.Next() {
		var raw string
		var p domain.ChannelPost
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(raw), &p); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// SeeChannel notes that everything up to now was read; news is false when it was before.
func (s *AccountStore) SeeChannel(channelID string) (news bool, err error) {
	err = s.write(func(tx *sql.Tx) error {
		res, err := tx.Exec(`UPDATE channels SET seen = (SELECT MAX(server_id) FROM channel_posts WHERE channel_id = ?1)
			WHERE id = ?1 AND seen < (SELECT MAX(server_id) FROM channel_posts WHERE channel_id = ?1);`, channelID)
		if err == nil {
			n, _ := res.RowsAffected()
			news = n > 0
		}
		return err
	})
	return news, err
}

// SetPostReaction notes the own reaction and counts it.
func (s *AccountStore) SetPostReaction(id, emoji string) error {
	return s.write(func(tx *sql.Tx) error {
		var raw string
		var p domain.ChannelPost
		if err := tx.QueryRow("SELECT post FROM channel_posts WHERE id = ?;", id).Scan(&raw); err != nil {
			return ErrNotFound
		}
		if err := json.Unmarshal([]byte(raw), &p); err != nil {
			return err
		}
		if p.Counts == nil {
			p.Counts = map[string]int{}
		}
		if p.MyReaction != "" {
			if p.Counts[p.MyReaction]--; p.Counts[p.MyReaction] <= 0 {
				delete(p.Counts, p.MyReaction)
			}
		}
		if emoji != "" {
			p.Counts[emoji]++
		}
		p.MyReaction = emoji
		post, err := json.Marshal(p)
		if err == nil {
			_, err = tx.Exec("UPDATE channel_posts SET post = ? WHERE id = ?;", string(post), id)
		}
		return err
	})
}

// DropPosts takes posts away: one, or with no id all that are too many or of channels nobody follows.
// It returns the files that nothing else uses.
func (s *AccountStore) DropPosts(id string) (files []string, err error) {
	where, args := "id = ?", []any{id}
	if id == "" {
		where, args = `channel_id IN (SELECT id FROM channels WHERE followed = 0) OR id IN (
			SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY channel_id ORDER BY server_id DESC) n FROM channel_posts) WHERE n > ?)`, []any{keepPosts}
	}
	err = s.write(func(tx *sql.Tx) error {
		all, err := shas(tx, "SELECT DISTINCT sha256 FROM channel_posts WHERE sha256 != '' AND ("+where+");", args...)
		if err != nil {
			return err
		}
		if _, err := tx.Exec("DELETE FROM channel_posts WHERE "+where+";", args...); err != nil {
			return err
		}
		files, err = unused(tx, all)
		return err
	})
	return files, err
}

func shas(tx *sql.Tx, query string, args ...any) ([]string, error) {
	rows, err := tx.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []string
	for rows.Next() {
		var f string
		if err := rows.Scan(&f); err != nil {
			return nil, err
		}
		all = append(all, f)
	}
	return all, rows.Err()
}

// Unused says whether nothing has a file any more.
func (s *AccountStore) Unused(sha string) bool {
	tx, err := s.db.Begin()
	if err != nil {
		return false
	}
	defer func() { _ = tx.Rollback() }()
	files, err := unused(tx, []string{sha})
	return err == nil && len(files) == 1
}

// unused are the files that no message, status or post has any more.
func unused(tx *sql.Tx, all []string) (files []string, err error) {
	for _, f := range all {
		var used bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM messages WHERE media_sha256 = ?1) OR EXISTS(SELECT 1 FROM statuses WHERE sha256 = ?1)
			OR EXISTS(SELECT 1 FROM channel_posts WHERE sha256 = ?1);`, f).Scan(&used); err != nil {
			return nil, err
		}
		if !used {
			files = append(files, f)
		}
	}
	return files, nil
}

// Post gives one post of a channel.
func (s *AccountStore) Post(id string) (domain.ChannelPost, error) {
	var raw string
	var p domain.ChannelPost
	err := s.db.QueryRow("SELECT post FROM channel_posts WHERE id = ?;", id).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	if err == nil {
		err = json.Unmarshal([]byte(raw), &p)
	}
	return p, err
}

func (s *AccountStore) postFile(id string) (File, error) {
	var post string
	var f File
	var p domain.ChannelPost
	err := s.db.QueryRow("SELECT post, sha256, raw FROM channel_posts WHERE id = ?;", id).Scan(&post, &f.SHA256, &f.Raw)
	if errors.Is(err, sql.ErrNoRows) {
		return File{}, ErrNotFound
	}
	if err == nil {
		err = json.Unmarshal([]byte(post), &p)
	}
	if err != nil {
		return File{}, err
	}
	return fileOf(f, p.MessageRecord)
}

func fileOf(f File, m domain.MessageRecord) (File, error) {
	switch {
	case m.Media != nil:
		f.Mime, f.Name = m.Media.MimeType, m.Media.FileName
	case m.VoiceNote != nil:
		f.Mime = m.VoiceNote.MimeType
	default:
		return File{}, ErrNotFound
	}
	return f, nil
}
