# Contributing to Lanner

Thanks for contributing to Lanner. Please read [AGENTS.md](AGENTS.md) first for architecture invariants and hard rules.

---

## 1. Development Setup

### Prerequisites
- **Node.js** 22+ and **pnpm** 10+
- **Git** 2.40+
- *(Phase 2+)* **Go** 1.26+
- *(Phase 3+)* Platform WebView dependencies & Wails v3 CLI (documented in `desktop/README.md`)

### Quick Start
```bash
git clone <repo-url> lanner
cd lanner
pnpm install
pnpm dev
```

---

## 2. Branch & PR Workflow

1. Branch from `main` using a descriptive prefix:
   - `feat/<short-name>` — new capability
   - `fix/<short-name>` — bug fix
   - `docs/<short-name>` — documentation / ADRs
   - `chore/<short-name>` — tooling, CI, dependencies
   - `refactor/<short-name>` — behavior-preserving cleanup
2. Keep pull requests focused on a single logical change.
3. Fill out `.github/PULL_REQUEST_TEMPLATE.md`, including visual/motion checks where relevant.
4. Ensure CI passes (`typecheck`, `test`, `build`, and Go checks once Phase 2 lands).
5. Squash-merge is preferred for keeping `main` history clean and readable.

---

## 3. Commit Conventions

Use [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <imperative summary>
```

Common types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`.

Examples:
- `feat(composer): morph send button into voice record control`
- `fix(bidi): detect arabic first-strong character after leading emoji`
- `docs(motion): register photo lightbox layoutId transition`
- `ci(release): gate desktop matrix on desktop/wails3 config`

---

## 4. Running Tests & QA Checklist

Run all checks locally before opening a PR:

```bash
pnpm typecheck
pnpm test
pnpm build
```

For UI, theme, or motion changes, also check:
- **Dark & Light modes:** Warm Obsidian (`#111110`) and Warm Alabaster (`#F8F7F4`) contrast and hairlines.
- **Bilingual bidi:** Messages containing Arabic-only, English-only, Arabic-with-English-inline, and English-with-Arabic-inline text, plus timestamps/badges (`tabular-nums`).
- **Multi-account:** Switch between two accounts and verify drafts, unread counts, search queries, and open drawers remain isolated.
- **Motion:** Check animation smoothness at `1x` and `0.25x` (Motion Inspector) and verify `prefers-reduced-motion: reduce` disables spring travel cleanly.
- **Keyboard:** Verify `Cmd/Ctrl+K` command palette, `Esc` modal/drawer dismissal, and focus outlines.

---

## 5. Stable vs Canary Testing

Lanner ships two isolated desktop channels (Phase 3 — see [docs/release-and-updates.md](docs/release-and-updates.md)):

| Channel | App Name | Bundle / App ID | Branch / Tag | Purpose |
|---|---|---|---|---|
| **Stable** | `Lanner` | `com.lanner.stable` | `vX.Y.Z` | Daily-driver releases |
| **Canary** | `Lanner Canary` | `com.lanner.canary` | `vX.Y.Z-canary.N` | Early testing alongside Stable |

Both channels use separate data directories, tray icons, and updater feeds so you can test Canary builds without risking your Stable databases or sessions.

When reporting a bug against a desktop build, always include the **channel** (`Stable` or `Canary`), **version**, and **OS**.

---

## 6. Documentation Update Rules

Docs are living specifications, not afterthoughts. Update them in the **same PR** whenever you change:

- **RPC methods or real-time events** → [docs/contracts.md](docs/contracts.md)
- **Colors, spacing, fonts, or bidi behavior** → [docs/design-system.md](docs/design-system.md)
- **Springs or `layoutId` shared elements** → [docs/motion.md](docs/motion.md)
- **Process lifecycle, Tray Sleep, or RAM budgets** → [docs/architecture.md](docs/architecture.md)
- **SQLite schema, FTS5, backups, or exports** → [docs/database.md](docs/database.md)
- **Packaging, channels, or updater manifest** → [docs/release-and-updates.md](docs/release-and-updates.md)
- **Major architectural trade-offs** → add a new ADR in `docs/adr/`
