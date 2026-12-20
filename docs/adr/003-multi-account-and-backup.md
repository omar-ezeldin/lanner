# ADR 003: Per-Account Storage Isolation & Atomic Encrypted Backups

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Multi-account WhatsApp users commonly separate personal, university, and work numbers. Sharing a single SQLite database or media directory risks accidental cross-account leaks, messy account deletion, complex partial restores, and fragile live file copies while SQLite WAL is active.

## Decision

1. **Physical per-account isolation:** Store every account under `accounts/<accountId>/{whatsmeow.db,messages.db,media/}` with its own SQLite WAL + FTS5 index and content-addressed media/WebP thumbnail cache.
2. **Atomic snapshots via `VACUUM INTO`:** All local backups snapshot active databases using SQLite's `VACUUM INTO`, never by copying live `.db` files directly.
3. **Optional AES-256-GCM encryption envelope:** Users may protect `.lanner-backup` archives with a passphrase derived via Argon2id. No passphrase recovery mechanism exists on disk.
4. **Portable per-chat exports:** Support standalone JSON and styled HTML (with automatic per-message RTL/LTR bidi rendering) exports per conversation.

## Consequences

### Positive
- Removing or restoring one account cannot corrupt or leak data from another.
- Per-account FTS5 indexes stay small and consistently meet the `<5ms` search goal over 100k+ messages.
- Consistent backups can be taken safely even while new messages arrive.
- Encrypted backups remain safe to store on external drives or cloud sync folders.

### Negative / Trade-offs
- Media sent to *two different accounts* is stored once per account rather than globally deduplicated — an intentional trade-off favoring strict privacy and clean deletion.
- Slight memory/page-cache overhead per open account (~16 MB SQLite cache ceiling per `messages.db`).
