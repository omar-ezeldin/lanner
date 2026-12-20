## Summary
Describe what changed and why. Link related issues if applicable (e.g., `Closes #12`).

## Type of Change
- [ ] `feat` — New feature
- [ ] `fix` — Bug fix
- [ ] `refactor` — Code restructuring without behavior change
- [ ] `perf` — Performance improvement
- [ ] `docs` — Documentation / ADR update
- [ ] `ci` / `build` / `chore` — Tooling or infrastructure

## Hard Invariants Checklist
- [ ] UI components communicate **only** via `Transport` / Zustand stores (no direct `fetch`, `WebSocket`, Wails bindings, or `MockEngine` imports in UI).
- [ ] Spring physics are imported from `frontend/src/motion/springs.ts` (no magic inline spring configs).
- [ ] Animations use GPU-composited properties only (`transform`, `opacity`).
- [ ] Multi-account state and storage isolation are preserved.
- [ ] Per-message RTL/LTR bidi detection and `tabular-nums` are preserved.

## Documentation Updated
- [ ] Not needed (internal change)
- [ ] `docs/contracts.md` (RPC / event changes)
- [ ] `docs/motion.md` (`layoutId` registry / spring changes)
- [ ] `docs/design-system.md` (tokens / typography / layout)
- [ ] `docs/database.md` (schema / backups / exports)
- [ ] `docs/release-and-updates.md` (channels / packaging / updater)
- [ ] New ADR under `docs/adr/`

## Verification
Paste exact status of checks run locally:
- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm build`
- [ ] Playwright E2E / visual QA (if applicable)
- [ ] Verified Warm Obsidian (dark) **and** Warm Alabaster (light) (for UI changes)
- [ ] Verified Arabic RTL + English LTR mixed messages (for chat/input changes)
- [ ] Verified `prefers-reduced-motion` and `0.25x` Motion Inspector (for motion changes)

## Screenshots / Notes
Add before/after screenshots or short clips for visual or motion changes.
