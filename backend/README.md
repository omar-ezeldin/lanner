# Lanner Backend (Phase 2)

> **Status:** Planned — Phase 2 has not started yet. During Phase 1, the frontend runs against `MockEngine` behind `frontend/src/transport/`.

This directory will house the **Go 1.26+ core engine** powering Lanner's protocol, storage, search, media, backup, and update subsystems.

---

## Planned Stack

- **Language:** Go 1.26+
- **WhatsApp Multidevice:** `go.mau.fi/whatsmeow`
- **Database:** SQLite in WAL mode with **FTS5** full-text search (`<5ms` over 100k+ messages)
- **Media:** Content-addressed SHA-256 blob storage + bounded worker pool for WebP thumbnails
- **Encryption:** Argon2id + AES-256-GCM optional backup envelope
- **API Adapter:** Local HTTP + WebSocket server implementing the exact `Transport` contract in [../docs/contracts.md](../docs/contracts.md) (for standalone Phase 2 dev before Wails v3 integration)

---

## Planned Structure

```text
backend/
├── go.mod
├── cmd/lannerd/             # Standalone Phase 2 daemon (local HTTP + WS)
└── internal/
    ├── transport/           # Canonical Go RPC structs, events, JSON parity fixtures
    ├── accounts/            # Per-account lifecycle, QR pairing, isolated runners
    ├── whatsapp/            # whatsmeow adapter, outbound queue, receipts, presence
    ├── store/               # SQLite WAL + FTS5 schema, migrations, queries
    ├── media/               # Content-addressed blobs, WebP thumbnail cache, LRU eviction
    ├── backup/              # Atomic VACUUM INTO snapshots, AES-256-GCM envelope, JSON/HTML export
    └── updater/             # Release check, Ed25519 + SHA-256 verification, WAL flush
```

---

## Key Invariants

- Strictly isolate every account under `accounts/<accountId>/{whatsmeow.db,messages.db,media/}` — see [../docs/database.md](../docs/database.md).
- Match `json:"camelCase"` tags 1:1 with `frontend/src/transport/` and verify via shared golden fixtures.
- Support clean `PRAGMA wal_checkpoint(TRUNCATE)` shutdown hooks for safe upgrades.
- Once `backend/go.mod` is committed, the `backend-go` job in [../.github/workflows/ci.yml](../.github/workflows/ci.yml) activates automatically.
