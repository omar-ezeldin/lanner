# ADR 001: Go + Wails v3 + React Stack

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Lanner needs to deliver a **fast, calm, low-RAM desktop WhatsApp client** with multi-account support, bilingual Arabic/English typography, fluid spring animations, and maintainable cross-platform builds across Windows, macOS, and Linux.

We evaluated:
1. **Electron + Node.js (`baileys`):** Huge ecosystem and quick UI prototyping, but ships a full Chromium + Node runtime (~350–700+ MB idle RAM, 100+ MB installers).
2. **Tauri v2 (Rust) + React + Node sidecar (`baileys`):** Lightweight shell, but either requires shipping a separate JS sidecar for WhatsApp protocol or maintaining an immature Rust WhatsApp library.
3. **Go (`whatsmeow`) + Wails v3 + React:** Mature, battle-tested Go WhatsApp multidevice library (`whatsmeow`), tiny single native binary, system WebView (no bundled Chromium), and rich React UI with `motion/react`.

## Decision

Adopt **Go 1.26+ (`whatsmeow`) + Wails v3 + React 19 (TypeScript, Vite, Tailwind CSS, Zustand, `motion/react`)** delivered in three phases:
- **Phase 1:** Frontend UI, design system, motion system, and typed `Transport` / `MockEngine`.
- **Phase 2:** Go core engine with `whatsmeow`, SQLite WAL + FTS5, and local HTTP + WS adapter.
- **Phase 3:** Wails v3 desktop shell, Tray Sleep, CGO-free Windows builds (`purego`), native notifications, and installers.

## Consequences

### Positive
- Dramatically lower memory footprint (~110–170 MB idle on Windows, ~70–120 MB on macOS/Linux, ~25–40 MB in Tray Sleep).
- Single Go binary owns protocol state, SQLite databases, encryption, media caching, and auto-updates.
- React + `motion/react` delivers rapid UI craft, bilingual bidi typography, and testable browser development before wiring desktop APIs.

### Negative / Trade-offs
- Minor rendering differences exist between WebView2 (Windows) and WebKit (macOS/Linux); mitigated by sticking to standard CSS, testing both engines in Phase 3, and keeping animations GPU-composited.
- Team works across two languages (TypeScript and Go); mitigated by a strict JSON-serializable `Transport` contract (`docs/contracts.md`) and parity fixture tests.
