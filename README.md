# Lanner

An independent WhatsApp app for Windows, named after a falcon. Built with **Go**, **Wails v3** and **React**.

![Lanner with made-up chats](site/shots/chats.webp)

- **Reads quietly.** No blue ticks, no "online", no "typing", until you turn it off.
- **Chats, status, channels, groups and communities**, with several accounts side by side.
- **Your chats stay on your computer**, in a database per account. Lanner has no server of its own.
- **Arabic and English**, each message its own way round.
- **Every movement plays back in reverse**, on `transform` and `opacity` only, and stands still when Windows asks for less motion.

It can't call, it can't open photos that are to be seen once, and it only runs on Windows so far. WhatsApp doesn't support apps like this one and may block a number that uses one.

## Install

Take the newest `…-windows-amd64-setup.exe` from [Releases](https://github.com/omar-ezeldin/lanner/releases). Windows warns you the first time, because the installer has no certificate yet: "More info", then "Run anyway". From then on it updates itself when you close it.

**Lanner Canary** gets every change first and lives beside **Lanner**, with its own chats and settings.

---

## Tech Stack

| Layer | Technology | Role |
|---|---|---|
| **Frontend UI** | React 19, TypeScript, Vite, Tailwind CSS | Views, virtualized lists, composer, media lightbox, command palette |
| **State & Motion** | Zustand, `motion/react` | Client state backed strictly by `Transport`, spring choreography |
| **Icons & Fonts** | Lucide, `Plus Jakarta Sans`, `IBM Plex Sans Arabic` | Minimal iconography and bilingual typography |
| **Core Engine** | Go 1.26+, `whatsmeow` | Multi-device WhatsApp protocol, local events, media pipeline |
| **Storage** | SQLite (WAL + FTS5) | Per-account isolated DBs, `<5ms` search across 100k+ messages |
| **Desktop Shell** | Wails v3 (system WebView) | Native tray, Tray Sleep, notifications, installers, auto-updater |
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
│  │         Go Engine  /  MockEngine (demo)            │  │
│  │  whatsmeow · SQLite WAL+FTS5 · Media · Updater     │  │
│  └────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────┘
```

All UI components communicate exclusively through the typed `Transport` interface (`frontend/src/transport/`). The demo in the browser runs a `MockEngine` with made-up chats behind that contract; the desktop app runs the Go engine.

---

## Work on it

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
├── frontend/          # React + TypeScript + Vite client (MockEngine + UI)
├── backend/           # Go core engine (whatsmeow, SQLite WAL+FTS5, local API)
├── desktop/           # Wails v3 shell, tray sleep, installers, updater
├── site/              # The website
├── docs/              # Architecture, contracts, design system, motion, DB, releases, ADRs
├── .github/           # Issue/PR templates and CI/Release workflows
├── AGENTS.md          # Hard invariants and conventions for contributors & AI agents
├── CONTRIBUTING.md    # Branching, testing, Stable vs Canary workflow, commit style
└── LICENSE            # MIT License
```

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
