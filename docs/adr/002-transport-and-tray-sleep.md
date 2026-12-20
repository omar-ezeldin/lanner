# ADR 002: Strict `Transport` Boundary & Tray Sleep

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Building the frontend first (Phase 1) risks coupling UI components to mock data or later forcing painful rewrites when attaching the Go engine (Phase 2) and Wails v3 shell (Phase 3). Additionally, keeping a hidden WebView process resident in the background wastes 80–200+ MB of RAM when the user only wants incoming message notifications.

## Decision

1. **Strict `Transport` boundary:** Every UI data read and mutation passes through Zustand stores calling `frontend/src/transport/`. `MockEngine` is only imported in app bootstrap and tests.
2. **Tray Sleep lifecycle:** Closing the window (when Tray Sleep is enabled) **destroys the WebView** while leaving the Go engine connected in the background for live sync and native OS notifications. Clicking the tray icon or a notification spawns a fresh WebView against bundled local assets and hydrates immediately via `getBootstrapSnapshot()`.

## Consequences

### Positive
- Swapping Phase 1 (`MockTransport`) → Phase 2 (`HttpWsTransport`) → Phase 3 (`WailsTransport`) requires zero changes to React components.
- Background RAM drops from ~110–170+ MB to **~25–40 MB** while preserving instant notifications.
- Reopen time stays around **~200ms** because assets are local and the engine never disconnected.
- Every real-time event carries a monotonic `seq` number so fresh WebViews never miss messages committed during sleep.

### Negative / Trade-offs
- Transient UI-only state (ephemeral hover states, open menus) resets on sleep/reopen unless persisted in lightweight UI preferences (`activeAccountId`, `activeChatId`, `composerDrafts`).
- Developers must resist shortcuts like importing `MockEngine` or calling `fetch()` directly inside components.
