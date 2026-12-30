# Database, Media Cache, Backups & Exports

Every linked WhatsApp account in Lanner is **physically isolated on disk**. Deleting, corrupting, or restoring one account never affects any other account.

---

## 1. Per-Account Directory Layout

Under the platform app data directory (channel-scoped — e.g. `com.lanner.stable` vs `com.lanner.canary`):

```text
<app-data-dir>/
├── app-config.json              # Theme, window prefs, channel metadata, account index
└── accounts/
    └── <accountId>/
        ├── whatsmeow.db         # Signal keys, device identity, contacts, sync state (owned by whatsmeow)
        ├── whatsmeow.db-wal
        ├── whatsmeow.db-shm
        ├── messages.db          # Lanner chat/message store + FTS5 full-text search index
        ├── messages.db-wal
        ├── messages.db-shm
        └── media/
            ├── blobs/
            │   └── <sha256[0:2]>/
            │       └── <sha256> # Content-addressed original encrypted/decrypted media file
            └── thumbs/
                └── <sha256>.webp # Cached WebP thumbnail (bounded size, regenerated on demand)
```

### Isolation Guarantees
- `accounts/<id>/` contains **everything** belonging to that account.
- No cross-account joins or shared `messages.db` tables.
- A deleted message takes its file with it. The hash is noted in `leaving_files` in the same transaction; the file goes once no message, status or channel post has it, and is tried again every 20 seconds and after a restart if it couldn't be deleted.
- Removing an account with `deleteLocalData: true` cleanly closes its SQLite handles and removes only `accounts/<id>/`.

---

### Received means stored

- WhatsApp is told that a message has arrived only after `messages.db` has it. What isn't confirmed is sent again with the next connection.
- Held back is only what can be stored later: a full disk, a busy or closed database (`store.MayPass`). What would fail every time is confirmed, or it would come back for ever.
- The library keeps the text of a message it has unlocked until it is stored (`EnableDecryptedEventBuffer`): it can't be unlocked twice.
- After a miss Lanner connects anew once 4 MB can be written, after a minute at the earliest, then after 2, 4, 8 and at most 15 minutes. `heldBack` on the account says so over the chat list.
- Not covered: old chats that the phone hands over after linking. The library doesn't wait for those.

## 2. SQLite Configuration (`messages.db`)

Applied on every connection open:

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -16000; -- ~16 MB page cache per account
```

- **WAL mode** allows concurrent reads (scrolling, FTS5 search) while incoming messages write smoothly.
- **Single writer goroutine** (or serialized write mutex) prevents `SQLITE_BUSY` contention under bursty sync.

---

## 3. Core Schema (`messages.db`)

```sql
CREATE TABLE IF NOT EXISTS chats (
  id              TEXT PRIMARY KEY,          -- WhatsApp JID
  title           TEXT NOT NULL,
  is_group        INTEGER NOT NULL DEFAULT 0,
  avatar_sha256   TEXT,
  unread_count    INTEGER NOT NULL DEFAULT 0,
  is_pinned       INTEGER NOT NULL DEFAULT 0,
  is_archived     INTEGER NOT NULL DEFAULT 0,
  muted_until     TEXT,                      -- ISO 8601 UTC or NULL
  last_message_id TEXT,
  last_activity_at TEXT NOT NULL,            -- ISO 8601 UTC
  draft_text      TEXT NOT NULL DEFAULT '',
  updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chats_activity
  ON chats (is_archived, is_pinned DESC, last_activity_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id              TEXT PRIMARY KEY,
  chat_id         TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id       TEXT NOT NULL,
  sender_name     TEXT,
  from_me         INTEGER NOT NULL,
  kind            TEXT NOT NULL,             -- text, image, video, voice, poll, ...
  body            TEXT NOT NULL DEFAULT '',  -- Message text or caption
  dir             TEXT NOT NULL DEFAULT 'ltr', -- Precomputed 'ltr' | 'rtl'
  status          TEXT NOT NULL DEFAULT 'sent',
  reply_to_id     TEXT,
  media_sha256    TEXT,
  metadata_json   TEXT,                      -- Polls, voice waveform, location, reactions
  is_starred      INTEGER NOT NULL DEFAULT 0,
  edited_at       TEXT,
  deleted_scope   TEXT,                      -- NULL | 'me' | 'everyone'
  created_at      TEXT NOT NULL              -- ISO 8601 UTC
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_time
  ON messages (chat_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_starred
  ON messages (is_starred, created_at DESC)
  WHERE is_starred = 1;

CREATE TABLE IF NOT EXISTS media_assets (
  sha256          TEXT PRIMARY KEY,
  mime_type       TEXT NOT NULL,
  file_name       TEXT,
  size_bytes      INTEGER NOT NULL,
  width           INTEGER,
  height          INTEGER,
  duration_ms     INTEGER,
  thumb_ready     INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reactions (
  message_id      TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  sender_id       TEXT NOT NULL,
  emoji           TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (message_id, sender_id)
);
```

---

## 4. FTS5 Full-Text Search (`<5ms` across 100k+ messages)

```sql
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  body,
  sender_name,
  content='messages',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

-- Keep FTS index synchronized via triggers
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, body, sender_name)
  VALUES (new.rowid, new.body, coalesce(new.sender_name, ''));
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, body, sender_name)
  VALUES ('delete', old.rowid, old.body, coalesce(old.sender_name, ''));
END;

CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF body, sender_name ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, body, sender_name)
  VALUES ('delete', old.rowid, old.body, coalesce(old.sender_name, ''));
  INSERT INTO messages_fts(rowid, body, sender_name)
  VALUES (new.rowid, new.body, coalesce(new.sender_name, ''));
END;
```

### Arabic & English Search Notes
- `unicode61 remove_diacritics 2` normalizes diacritics across Latin and Arabic scripts so searches stay forgiving and fast.
- For sub-5ms response times over 100k+ rows:
  - Always cap results (`LIMIT 50` with cursor pagination).
  - Restrict joins by `chat_id` when searching inside a single chat.
  - Run periodic `INSERT INTO messages_fts(messages_fts) VALUES('optimize');` during idle maintenance.
- Prefix queries (`term*`) power instant live filtering inside the Command Palette (`Cmd/Ctrl+K`).

---

## 5. Content-Addressed Media & WebP Thumbnail Cache

- Downloaded media files are hashed with **SHA-256** and stored once under `media/blobs/<prefix>/<sha256>`.
- Forwarded or duplicate media inside an account reuses the exact same blob — zero duplicate disk usage.
- Images and video posters generate compact **WebP thumbnails** (`max 480px` long edge, quality ~78) stored in `media/thumbs/<sha256>.webp`.
- Timeline scrolling serves thumbnails exclusively; the full blob is loaded on demand when entering the photo lightbox or clicking Download.
- An LRU cache cap (configurable, default ~500 MB per account) can evict regenerable thumbnails and unpinned cached blobs without removing message records.

---

## 6. Atomic Snapshot Backups (`VACUUM INTO`)

Never copy live `.db` files directly while WAL writes are active.

### Backup Flow
1. Produce consistent point-in-time snapshots inside a temp directory using SQLite's built-in atomic command:
   ```sql
   VACUUM INTO '<temp>/messages.db';
   VACUUM INTO '<temp>/whatsmeow.db';
   ```
   *(Optionally include `media/` manifest and selected/all blobs.)*
2. Bundle into a `.lanner-backup` archive containing:
   - `manifest.json` (schema version, account metadata, SHA-256 checksums for every entry, timestamp)
   - `messages.db`
   - `whatsmeow.db` (optional when creating message-only archives)
   - `media/` (optional)
3. Verify checksums after writing.

### Optional AES-256-GCM Encryption Envelope
When the user supplies a passphrase, the backup archive is wrapped in a versioned encrypted envelope:

```text
[Magic: "LNRB" (4B)] [Version: 0x01 (1B)] [Argon2id Params] [Salt (16B)] [Nonce (12B)] [Ciphertext + 16B GCM Tag]
```

- **Key derivation:** Argon2id from user passphrase + random 16-byte salt.
- **Cipher:** AES-256-GCM with unique random 12-byte nonce.
- **Zero-knowledge recovery:** Lanner does not store backup passphrases. Losing the passphrase makes the encrypted backup permanently unrecoverable.

---

## 7. Portable Per-Chat Exports (JSON / HTML)

Users can export any single chat from the right slide-out drawer without exposing internal SQLite details:

- **JSON (`export.json`):** Clean, self-contained schema containing chat metadata, participants, ordered messages (with `dir`, `replyToId`, reactions, poll results, voice durations), and relative media file paths if `includeMedia` is enabled.
- **HTML (`export.html`):** Standalone readable archive styled with Warm Alabaster / Warm Obsidian CSS variables, automatic per-message RTL/LTR rendering, embedded date dividers, and clickable relative links to bundled media in `./media/`.

## Photos and videos in HD

A photo in HD reaches a linked device twice: first a smaller one as an ordinary message, a moment later the sharp one, which names the first as
its message (`messageAssociation`). Lanner puts the sharp file into the first message (`wa/sharp.go`), so there is one bubble with one id for
words, reactions and answers. A sharp copy whose message isn't here is shown alone until that message comes, so that nothing is lost.
A small file that is loaded stays until the sharp one is loaded too; until then the copy is kept in the table `copies` and asked for at each
connection.
