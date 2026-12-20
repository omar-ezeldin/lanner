# Lanner — Project Status, Stats & Phase 3 Handoff

> **Snapshot date:** 2026-12-20  
> **Status:** **Phase 1 & Phase 2 COMPLETE, QA-verified, and pushed to `main`**  
> **Next:** **Phase 3** (Wails v3 desktop shell, Tray Sleep, Stable/Canary installers, Ed25519 auto-updater, live QR/phone pairing & media blob serving)

---

## 1. Repository & Collaboration Metadata

- **GitHub Repository:** https://github.com/omar-ezeldin/lanner (public, MIT License)
- **Local Path:** `~/programming/lanner`
- **Default Branch:** `main`
- **Collaborator:** `Lukefrost112` (Akram) — invited with `write` (`push`) access
- **Key Commits on `main`:**
  - `cca1a89` — `feat: complete Phase 1 frontend, docs, ADRs, and MockEngine`
  - `26fa424` — `feat: complete Phase 2 Go engine, whatsmeow manager, and HTTP/WS bridge`

---

## 2. Exact Project Stats (Pre-Status-Doc Snapshot)

- **Tracked files:** `88`
- **Lines of code & docs** (excluding `pnpm-lock.yaml` and `backend/go.sum`): **`29,651`**

### Breakdown by Area

| Area | Files | Lines | Notes |
|---|---:|---:|---|
| `frontend/` | 47 | 17,589 | React 19, TypeScript, Tailwind v4, Motion, Zustand, Virtualizer |
| `backend/` | 16 | 9,562 | Go 1.26+, `whatsmeow`, SQLite WAL + FTS5, HTTP/WS daemon |
| `docs/` | 10 | 1,398 | 6 subsystem docs + 4 ADRs |
| `.github/` | 5 | 536 | CI & cross-platform release workflows + issue/PR templates |
| `root` | 7 | 529 | `AGENTS.md`, `CONTRIBUTING.md`, `README.md`, `LICENSE`, workspace config |
| `desktop/` | 1 | 37 | Phase 3 Wails v3 placeholder |

### Breakdown by File Extension

| Extension | Files | Lines |
|---|---:|---:|
| `.go` | 14 | 9,489 |
| `.ts` | 20 | 8,646 |
| `.tsx` | 18 | 8,159 |
| `.md` | 18 | 1,962 |
| `.svg` | 5 | 481 |
| `.yml` | 2 | 434 |
| `.css` | 1 | 201 |
| `.gitignore` | 1 | 108 |
| `.json` | 3 | 84 |
| `.html` | 1 | 32 |

### Frontend Production Bundle (`frontend/dist/assets/`, `692 KB` total uncompressed)

| Asset | Size |
|---|---:|
| `index-*.js` | `282 KB` |
| `vendor-react-*.js` | `217 KB` |
| `vendor-motion-*.js` | `125 KB` |
| `vendor-icons-*.js` | `12 KB` |
| `index-*.css` | `48 KB` |

*Zero Vite chunk-size warnings (`> 500 KB`).*

---

## 3. Test, Benchmark & QA Metrics

### Automated Tests
- **Frontend (Vitest):** `8/8` test files, **`82/82` tests passing** (`143` `it(` blocks incl. parameterized/nested cases; `pnpm typecheck` & `pnpm build` exit `0`).
- **Backend (Go 1.26.5, `-tags fts5 -race`):** `6` tested packages (`text`, `store`, `media`, `backup`, `wa`, `server`, alongside `domain` & `cmd/lannerd`), **`21` top-level `Test*` suites passing** with `go vet -tags fts5 ./...`, `go test -tags fts5 -race -count=1 ./...`, and `go build -tags fts5 ./cmd/lannerd` exit `0`.

### SQLite FTS5 Search Benchmarks (1,200 mixed Arabic + English messages)
- Arabic diacritics (`أَحْمَدُ...إِلَى المَدْرَسَةِ الكَبِيرَةِ`): **`0.329 ms`**
- Arabic Alef / Yaa / Ta-Marbuta normalization: **`0.085 ms`**
- English prefix query: **`0.052 ms`**
- *(Target: `< 5 ms` across 100k+ messages)*

### Live `lannerd --seed-demo` HTTP + WebSocket E2E Smoke Test (`VERDICT: PASS`)
- **`9/9` checks passed** (and `34/36` prior pass before fixing all 10 QA findings, re-verified clean):
  - `GET /api/health` readiness, constant-time Bearer auth (`401` unauth HTTP / WS reject), strict CORS & WS Origin allowlist
  - **26/26** HTTP RPC routes + `/ws` event bus matching `WsTransport` & `docs/contracts.md` 1:1
  - English (`dir: "ltr"`) + Arabic RTL (`dir: "rtl"`) messages with fixed-width UTC `2006-01-02T15:04:05.000Z` timestamps
  - Outbound `POST /api/chats/presence` (`composing` / `recording` / `paused`) returning `204` with **`0` `typing.changed` echoes**
  - Same-second non-colliding `.lanner-backup` (`LNRB` v1 Argon2id + AES-256-GCM) and JSON/HTML exports
  - Updater `apply` before `download` properly returns `409 CONFLICT`; chunked/empty bodies accepted
  - Strict account isolation (`acc-personal` vs `acc-work`) & XSS-escaped HTML export
  - Clean `SIGTERM` shutdown with SQLite WAL checkpoint (`walFiles = []`, `0` races)

### UI Measurement Audit (`not-vibe-coded` `scripts/look.mjs`, 12 views)
- Views tested: `obsidian-desktop`, `alabaster-desktop`, `arabic-rtl-drawer`, `work-account`, `compact-1024x700`, `narrow-800x600`, `command-palette`, `backup-modal`, `update-modal`, `media-lightbox`, `voice-playing-and-hover`, `reply-and-sidebar-hover`
- **Faint text (`< 4.5:1`):** **`0`** across all 12 views (all avatars, unread badges, timestamps, placeholders, and modals pass WCAG AA)
- **Console / page errors:** **`0`**
- **Horizontal overflow:** **`0`** (tested down to `800×600`)
- **Surface contrast steps:** all **`>= 1.10`** in both Warm Obsidian and Warm Alabaster
- **Unnamed buttons:** **`0`**

---

## 4. Architecture & Design Context

- **Strict `Transport` Boundary:** React components communicate **only** via Zustand (`frontend/src/store/useLannerStore.ts`) and `frontend/src/transport/` (`MockEngine` by default, `WsTransport` via `VITE_TRANSPORT_MODE=ws`, Phase 3 Wails v3 bindings next). Zero direct `MockEngine`, `fetch`, or `WebSocket` calls inside UI components.
- **Design Language — "Crafted Warm Minimal":**
  - **Warm Obsidian (dark, default):** canvas `#0f0f0e`, rail `#1b1b18`, sidebar `#1d1d1a`, surface `#262622`, surface-active `#2b2b26`, bubble-in `#252521`, bubble-out `#153429`, muted `#a19b92`.
  - **Warm Alabaster (light):** canvas `#eeebe3`, rail `#ddd8cc`, sidebar `#f9f8f5`, surface `#ffffff`, surface-active `#eae6dc`, bubble-out `#d2e5da`, muted `#5b564e`.
  - **Typography:** `Plus Jakarta Sans` + `IBM Plex Sans Arabic` + `Instrument Serif` (editorial date rules & quiet moments), `tabular-nums`, automatic per-message RTL/LTR bidi detection, single-letter Arabic initials (`م`, `ب`, `س`) with `letter-spacing: 0`.
  - **UI Skills Rule (`AGENTS.md`):** *"Before any UI work, read the not-vibe-coded skill. Lanner's own design rules win where they disagree."* (`ui-ux-skills` plugin v1.0.0 is installed outside the repo at `~/skills/ui-ux-skills/`; `.agents/skills/` is gitignored.)
- **Completed Feature Inventory:**
  - **Phase 1 (Frontend):** Multi-account rail (`Personal` / `Work`, isolated caches/drafts/exports, `User`/`Briefcase` icons), virtualized sidebar & 68-msg timeline (`@tanstack/react-virtual`, `ResizeObserver` dynamic `paddingEnd`, `Math.ceil` `measureElement`), scroll-only `Instrument Serif` date pill, seamless curved SVG `BubbleTail`s, bespoke 2-row **60fps `rAF` `translate3d` voice-note player** (optically centered pure-filled Play SVG, drag-scrub `role="slider"`, dual-layer `clip-path` sweep, `1×/1.5×/2×` speed), side-anchored `@container` hover toolbar (flips above bubble below `620px`) + portal right-click context menu, `MediaLightbox`, `CommandPalette` (`Ctrl+K` / Arabic `e.code === 'KeyK'`, `@personal`/`@work`, `/backup`/`/theme`/`/update`/`/mute`/`/unread`/`/slowmo`), `BackupModal` (AES-256-GCM + Blob JSON/HTML downloads), `UpdateModal` (Canary/Stable + Ed25519 UI), `J`/`K`/`R`/`Esc` navigation, outbound `sendPresence` wired in `ComposerDock`, and all 11 Akram live-testing fixes resolved.
  - **Phase 2 (Go Backend + WS Bridge):** Isolated per-account storage `<dataDir>/accounts/<accountId>/{whatsmeow.db,messages.db,media/}`, SQLite WAL + FTS5 with Arabic normalization, SHA-256 content-addressed media cache with traversal guards, atomic `VACUUM INTO` + `LNRB` v1 Argon2id/AES-256-GCM backups + escaped HTML/JSON export, multi-account `whatsmeow` adapter (QR/phone pairing, real sender JID/`fromMe` on reactions & polls, `DecryptPollVote` forwarding, **outbound `SendChatPresence`**), idempotent `SeedDemo()`, 26-route HTTP + WS server (`cmd/lannerd`) with Bearer auth & strict CORS/Origin, and CI Go job using `-tags fts5 -race`.

---

## 5. Local Run & Test Commands

```bash
# Frontend (MockEngine — default)
pnpm install
pnpm dev
pnpm typecheck && pnpm test && pnpm build

# Backend (Go 1.26+, requires -tags fts5)
cd backend
go vet -tags fts5 ./...
go test -tags fts5 -race -count=1 ./...
go build -tags fts5 ./cmd/lannerd

# Live Frontend + Go Daemon (demo data, no phone link needed)
cd backend && go run -tags fts5 ./cmd/lannerd --seed-demo
VITE_TRANSPORT_MODE=ws pnpm dev
```

---

## 6. Phase 3 Roadmap & Known Follow-Ups

1. **Wails v3 Desktop Shell (`desktop/`):** Native OS WebViews (WebView2 / WKWebView / WebKitGTK), system tray + **Tray Sleep** (destroying WebView on close while Go stays synced), native OS notifications, `purego` CGO-free Windows builds.
2. **Side-by-Side Release Channels & Installers:** Stable (`com.lanner.stable`) vs Canary (`com.lanner.canary`) isolated install/data dirs; Windows per-user NSIS (`/S`), macOS `.dmg`/`.app`/`.tar.gz`, Linux `.deb`/`.AppImage`.
3. **Real Signed Auto-Updater:** `backend/internal/updater/` Ed25519 manifest verifier + `backend/cmd/lanner-sign/` CLI signer tool + unit tests (valid sig, tampered manifest, wrong channel, SHA-256 mismatch), wired into `.github/workflows/release.yml`.
4. **Live WhatsApp Completion:**
   - HTTP/WS routes for QR & phone pairing (`/api/accounts/pair/qr`, `/api/accounts/pair/phone`).
   - Media download/upload (`DownloadAny` / `Upload`) and `/api/media/blob` serving (+ optional `media/blobs/` + `media/thumbs/` WebP thumbnail split).
   - Persist original poll creation `MessageSecret` in SQLite so live WhatsApp `BuildPollVote` / `DecryptPollVote` works end-to-end against real WhatsApp servers.
5. **Minor Polish Backlog:**
   - Slightly loosen active `All` tab pill horizontal padding at narrow `800×600` (`244px` sidebar).
   - Self-host static WOFF2 weights for `Plus Jakarta Sans`, `IBM Plex Sans Arabic`, `Instrument Serif` (and load `JetBrains Mono` if desired for `--font-mono`) prior to offline desktop packaging.
   - Mirror `TIMEOUT` handling / update `docs/design-system.md` minor `AccountRail` `+`/Settings notes as those land in Phase 3.
