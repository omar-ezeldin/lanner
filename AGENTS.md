# AGENTS.md — Contributor & AI Agent Guide

This file defines the architecture map, hard invariants, commands, and conventions for working in **Lanner**. Every human contributor and AI coding agent must follow these rules.

---

## 1. Architecture Map

```text
lanner/
├── frontend/                   # Phase 1: React + TypeScript + Vite SPA
│   └── src/
│       ├── transport/          # Single boundary: Transport interface, types, events, adapters & Phase 1 mockEngine.ts
│       ├── store/              # Zustand store calling Transport exclusively
│       ├── motion/             # Centralized springs.ts, shared motion variants, Motion Inspector
│       ├── theme/              # Warm Obsidian / Warm Alabaster CSS tokens & theme controller
│       ├── components/         # Pure UI components & layout shells
│       └── lib/                # Utilities (bidi detection, formatting, keyboard helpers)
├── backend/                    # Phase 2: Go 1.26+ engine (whatsmeow, SQLite WAL+FTS5, HTTP+WS)
├── desktop/                    # Phase 3: Wails v3 shell (tray, Tray Sleep, notifications, updater)
├── site/                       # Website: plain HTML/CSS/JS, no build step; falcon.js draws the bird, site.js moves it with the scroll
├── docs/                       # Canonical design, contract, database, motion, release docs + ADRs
└── .github/                    # Templates and CI/Release workflows
```

When in doubt about a design or contract decision, read the corresponding doc under `docs/` before writing code:
- Data & RPC types → [docs/contracts.md](docs/contracts.md)
- Colors, spacing, fonts, RTL → [docs/design-system.md](docs/design-system.md)
- Animations & `layoutId` → [docs/motion.md](docs/motion.md)
- Process lifecycle & Tray Sleep → [docs/architecture.md](docs/architecture.md)
- Storage, FTS5, backups, exports → [docs/database.md](docs/database.md)
- Channels & updater → [docs/release-and-updates.md](docs/release-and-updates.md)

---

## 2. Hard Invariants (Do Not Violate)

1. **Strict `Transport` Boundary**
   - React components must **only** read state from Zustand stores or invoke actions through `frontend/src/transport/`.
   - Components must **never** call `fetch()`, open `WebSocket`s, invoke Wails bindings directly, or touch SQLite/filesystem APIs.
   - Any new RPC method or real-time event must be added to [docs/contracts.md](docs/contracts.md) **and** the TypeScript contract in `frontend/src/transport/` (and the Go engine once Phase 2 lands).

2. **No `MockEngine` Imports in UI**
   - `MockEngine` (`frontend/src/transport/mockEngine.ts`) may **only** be imported from:
     - App bootstrap (`frontend/src/main.tsx` / `frontend/src/transport/index.ts` factory)
     - Test suites and test fixtures
   - Importing `MockEngine` inside `frontend/src/components/` or `frontend/src/store/` is forbidden.

3. **Centralized Motion Springs**
   - All Framer / `motion/react` spring physics must be imported from `frontend/src/motion/springs.ts` (`SPRING_SNAPPY`, `SPRING_FLUID`, `SPRING_GENTLE`, `SPRING_BOUNCE`).
   - Do not scatter inline magic `{ stiffness, damping, mass }` literals inside components.
   - Wrap the app root in `<MotionConfig reducedMotion="user">`.

4. **GPU-Composited Properties Only**
   - Animate **only** `transform` (`x`, `y`, `scale`, `rotate`), `opacity`, and `clip-path` where explicitly needed.
   - Never animate `width`, `height`, `top`, `left`, `margin`, `padding`, or `filter: blur()` on high-frequency interactions or scrolling lists.

5. **Document Every `layoutId`**
   - Shared-element animations using `layoutId` must be globally unique and scoped carefully (e.g., include entity ID when list-scoped).
   - Whenever you add, rename, or remove a `layoutId`, update the **layoutId Registry** table in [docs/motion.md](docs/motion.md) in the same PR.

6. **Automatic Per-Message RTL / LTR Bidi Detection**
   - Never hardcode `dir="ltr"` or `dir="rtl"` for an entire conversation thread.
   - Detect direction **per message body** (and per quote/caption/search snippet) using the first strong Unicode directional character (Arabic/Hebrew → `rtl`, Latin/etc. → `ltr`). Fallback to `dir="auto"` for editable inputs.
   - Always render timestamps, unread counts, and durations with `font-variant-numeric: tabular-nums` and keep numeric badges visually stable in both directions.

7. **Multi-Account Storage Isolation**
   - Account data must **never** share a database table, media directory, FTS index, or cache key without account scoping.
   - On disk: `accounts/<accountId>/{whatsmeow.db,messages.db,media/}` (see [docs/database.md](docs/database.md)).
   - In frontend state: store maps and selectors must key chat/message caches by `accountId` so switching accounts cannot leak threads, drafts, or search results.

8. **Crafted Warm Minimal Design Discipline**
   - Before any UI work, read the not-vibe-coded skill. Lanner's own design rules win where they disagree.
   - Use theme CSS custom properties / tokens from [docs/design-system.md](docs/design-system.md) — never hardcode pure `#000000` canvas or neon green accents.
   - Both **Warm Obsidian** (dark, default) and **Warm Alabaster** (light) must remain legible with crisp 1px hairlines.

9. **No Unsolicited Backend / External Calls**
   - During Phase 1, do not couple code to live WhatsApp servers or `wa-bridge`, and do not push to GitHub unless explicitly asked.

---

## 3. Commands

Run from the repository root (`/home/omar/programming/lanner`):

```bash
# Dependencies
pnpm install

# Development server (Vite + MockEngine)
pnpm dev

# Type-checking
pnpm typecheck

# Unit & component tests (Vitest)
pnpm test

# Production build
pnpm build

# End-to-end / visual & motion tests (Playwright, when configured in frontend/)
pnpm --dir frontend exec playwright test
```

> Note: Never report a task complete without running `pnpm typecheck`, `pnpm test`, and `pnpm build` (when code under `frontend/` is modified) and confirming their exact exit status. For docs-only changes, verify Markdown links and parse any edited YAML files.

### Phase 2+ Commands (Planned)
```bash
# Go engine (once backend/go.mod exists)
cd backend && go test ./... && go vet ./... && go build ./...

# Wails v3 desktop (once desktop/ exists)
cd desktop && wails3 dev
```

---

## 4. File Placement Rules

- **Do not** create orphan test/config/helper files at the repo root.
- **Transport types, adapters & Phase 1 MockEngine** → `frontend/src/transport/` (`mockEngine.ts` & `fixtures.ts` via `createTransport()`)
- **Zustand store** → `frontend/src/store/`
- **Spring tokens & motion primitives** → `frontend/src/motion/`
- **UI components** → `frontend/src/components/<domain>/` (e.g., `rail/`, `sidebar/`, `chat/`, `composer/`, `drawer/`, `modals/`, `command/`)
- **Tests** → colocated `*.test.ts(x)` next to source or under `frontend/tests/` (Playwright E2E specs under `frontend/e2e/` or `tests/e2e/` matching `playwright.config.ts`)
- **Design & architecture docs** → `docs/` and ADRs in `docs/adr/NNN-short-title.md`

---

## 5. PR & Review Conventions

- **Keep diffs scoped:** Do not mix unrelated refactors with feature work.
- **Contract-first changes:** Update `docs/contracts.md` before changing RPC signatures or events.
- **Motion changes:** Update `docs/motion.md` for new `layoutId`s or springs; verify both normal speed and `0.25x` Motion Inspector plus `prefers-reduced-motion`.
- **Visual changes:** Verify **both** Warm Obsidian (dark) and Warm Alabaster (light), plus mixed Arabic RTL + English LTR messages.
- **Multi-account changes:** Verify switching accounts clears active search/composer leaks and keeps per-account accent dots and unread badges accurate.
- **Commits:** Follow Conventional Commits (see [CONTRIBUTING.md](CONTRIBUTING.md)).
