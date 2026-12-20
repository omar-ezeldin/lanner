# Lanner

A fast, lightweight, multi-account desktop WhatsApp client built with **Go**, **Wails v3**, and **React** — designed with a **Crafted Warm Minimal** aesthetic, native-feeling fluid motion, and strict local-first data isolation.

> **Status:** Phase 1 — Frontend UI, design system, motion choreography, and typed `Transport` / `MockEngine` running in the browser. See the [Roadmap](#roadmap) for backend and desktop milestones.

---

## Philosophy: Crafted Warm Minimal

Most chat clients feel either bloated like a browser tab pretending to be an app or sterile like a spreadsheet. Lanner takes a calmer approach:

- **Warm Obsidian (dark, default):** `#111110` canvas, `#181816` sidebar, `#21211E` elevated bubbles and cards, subtle `rgba(255, 255, 255, 0.07)` 1px hairlines.
- **Warm Alabaster (light):** `#F8F7F4` canvas, `#FFFFFF` cards and bubbles, `#E9E6DF` hairlines.
- **Restrained Jade/Emerald accent:** `#10B981` (light) / `#34D399` (dark) reserved for primary actions, active states, unread counts, and status confirmation.
- **First-class bilingual typography:** `Plus Jakarta Sans` paired with `IBM Plex Sans Arabic`, tabular numerals for timestamps and voice durations, and automatic per-message RTL/LTR bidi detection.
- **Quiet, physical motion:** GPU-composited transitions (`transform`, `opacity`), centralized springs, `prefers-reduced-motion` compliance, and zero janky layout thrashing.

---

## Tech Stack

| Layer | Technology | Role |
|---|---|---|
| **Frontend UI** | React 19, TypeScript, Vite, Tailwind CSS | Views, virtualized lists, composer, media lightbox, command palette |
| **State & Motion** | Zustand, `motion/react` | Client state backed strictly by `Transport`, spring choreography |
| **Icons & Fonts** | Lucide, `Plus Jakarta Sans`, `IBM Plex Sans Arabic` | Minimal iconography and bilingual typography |
| **Core Engine** *(Phase 2)* | Go 1.26+, `whatsmeow` | Multi-device WhatsApp protocol, local events, media pipeline |
| **Storage** *(Phase 2)* | SQLite (WAL + FTS5) | Per-account isolated DBs, `<5ms` search across 100k+ messages |
| **Desktop Shell** *(Phase 3)* | Wails v3 (system WebView) | Native tray, Tray Sleep, notifications, installers, auto-updater |
| **Testing** | Vitest, Playwright | Unit/integration tests, visual & motion QA |

---

## Architecture Overview

```
┌──────────────────────────────────────────────────────────┐
│                 Wails v3 Desktop Shell                   │
│       (System Tray · Tray Sleep · OS Notifications)      │
│  ┌────────────────────────────────────────────────────┐  │
│  │           React + TypeScript Frontend              │  │
│  │   Components → Zustand Stores → Transport Layer    │  │
│  └─────────────────────────┬──────────────────────────┘  │
│                            │ RPC + Real-Time Event Stream │
│  ┌─────────────────────────┴──────────────────────────┐  │
│  │         Go Engine (Phase 2) / MockEngine (Phase 1) │  │
│  │  whatsmeow · SQLite WAL+FTS5 · Media · Updater     │  │
│  └────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────┘
```

All UI components communicate exclusively through the typed `Transport` interface (`frontend/src/transport/`). Phase 1 runs a deterministic in-memory `MockEngine` behind that contract; Phase 2/3 swap in the Go/Wails adapter with zero rewrites to React views.

Target memory footprint on desktop:
- **Tray Sleep** (WebView destroyed, Go engine connected): **~25–40 MB** (~200ms reopen)
- **Windows (WebView2):** ~110–170 MB idle / ~180–280 MB active
- **macOS / Linux (WebKit):** ~70–120 MB typical

---

## Quick Start (Phase 1)

Requires **Node.js 22+** and **pnpm 10+**.

```bash
# Install workspace dependencies
pnpm install

# Start the Vite dev server (runs MockEngine in the browser)
pnpm dev

# Type-check all TypeScript code
pnpm typecheck

# Run unit & component tests
pnpm test

# Build the production frontend bundle
pnpm build
```

For interactive motion debugging in development, open the built-in Motion Inspector (`0.25x` slow-motion playback) documented in [docs/motion.md](docs/motion.md).

---

## Repository Structure

```text
lanner/
├── frontend/          # Phase 1: React + TypeScript + Vite client (MockEngine + UI)
├── backend/           # Phase 2: Go core engine (whatsmeow, SQLite WAL+FTS5, local API)
├── desktop/           # Phase 3: Wails v3 shell, tray sleep, installers, updater
├── docs/              # Architecture, contracts, design system, motion, DB, releases, ADRs
├── .github/           # Issue/PR templates and CI/Release workflows
├── AGENTS.md          # Hard invariants and conventions for contributors & AI agents
├── CONTRIBUTING.md    # Branching, testing, Stable vs Canary workflow, commit style
└── LICENSE            # MIT License
```

---

## Roadmap

- **Phase 1 — Frontend & Motion Craft (Active)**
  - Warm Obsidian / Warm Alabaster theme system, bilingual RTL/LTR typography
  - Multi-account rail, chat list, virtualized timeline, morphing composer dock, voice player, polls, photo lightbox, slide-out info drawer, command palette
  - Typed `Transport` contract, `MockEngine` with realistic English & Arabic threads, Zustand stores
  - Vitest unit tests, Playwright visual/motion checks, and `0.25x` Motion Inspector
- **Phase 2 — Go Core Engine** *(see [backend/README.md](backend/README.md))*
  - Go 1.26+ engine with `whatsmeow`, QR pairing, multi-account isolation
  - SQLite WAL + FTS5 full-text search, WebP thumbnail cache, atomic backups & exports
  - Local HTTP + WebSocket adapter implementing the exact `Transport` contract
- **Phase 3 — Wails v3 Desktop Shell & Releases** *(see [desktop/README.md](desktop/README.md))*
  - System tray with Tray Sleep, native notifications, CGO-free Windows build (`purego`)
  - Side-by-side **Stable** (`com.lanner.stable`) and **Canary** (`com.lanner.canary`) channels
  - Cross-platform installers (Windows NSIS, macOS `.dmg`/`.app`/`.tar.gz`, Linux `.deb`/`.AppImage`) and Ed25519-signed auto-updater

---

## Documentation

Start here before making changes:

- [AGENTS.md](AGENTS.md) — Architecture map, hard invariants, commands, and conventions
- [CONTRIBUTING.md](CONTRIBUTING.md) — Workflow, testing, Stable vs Canary QA, and commit format
- [docs/architecture.md](docs/architecture.md) — Process model, data flow, Tray Sleep, and RAM budgets
- [docs/contracts.md](docs/contracts.md) — Complete `Transport` RPC & event contract + TS/Go parity rules
- [docs/design-system.md](docs/design-system.md) — Color tokens, typography, RTL/bidi rules, and layout specs
- [docs/motion.md](docs/motion.md) — Spring tokens, GPU rules, `layoutId` registry, and Motion Inspector
- [docs/database.md](docs/database.md) — Per-account SQLite WAL + FTS5 schema, backups, and exports
- [docs/release-and-updates.md](docs/release-and-updates.md) — Channels, packaging, signed manifests, and updater flow
- `docs/adr/` — Architecture Decision Records ([001](docs/adr/001-go-wails-react.md), [002](docs/adr/002-transport-and-tray-sleep.md), [003](docs/adr/003-multi-account-and-backup.md), [004](docs/adr/004-release-and-updater.md))

---

## Disclaimer

Lanner is an independent, unofficial client and is not affiliated with, endorsed by, or sponsored by WhatsApp LLC or Meta Platforms, Inc.

## License

MIT © 2026 Omar Ezzeldin — see [LICENSE](LICENSE).
