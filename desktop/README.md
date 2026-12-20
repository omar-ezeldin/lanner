# Lanner Desktop Shell (Phase 3)

> **Status:** Planned — Phase 3 has not started yet. See [../docs/architecture.md](../docs/architecture.md) and [../docs/release-and-updates.md](../docs/release-and-updates.md) for the full design.

This directory will house the **Wails v3** desktop wrapper that embeds the React SPA and the Go core engine into a single lightweight native binary.

---

## Planned Capabilities

- **Wails v3 Native Shell:** Uses OS-native WebView (WebView2 on Windows, WKWebView on macOS, WebKitGTK 4.1 on Linux) — zero bundled Chromium.
- **System Tray & Tray Sleep:** Closing the window can destroy the WebView while keeping the Go engine alive (~25–40 MB RAM) with ~200ms reopen via `getBootstrapSnapshot()`.
- **CGO-Free Windows Builds:** Uses `purego` / CGO-free bindings where applicable so Windows builds remain fast, reproducible, and easy to cross-compile.
- **Native Notifications:** OS toasts with sender name, message preview (respecting RTL/LTR text), and quick click-to-open-chat wake from Tray Sleep.
- **Side-by-Side Channels:**
  - **Stable:** `Lanner` (`com.lanner.stable`)
  - **Canary:** `Lanner Canary` (`com.lanner.canary`)
- **Cross-Platform Installers:**
  - Windows: per-user NSIS installer (`*-setup.exe`, silent `/S` upgrade, no UAC) + portable `.exe`
  - macOS: `.dmg`, `.app`, `.tar.gz`
  - Linux: `.deb`, `.AppImage`
- **Signed Auto-Updater:** Consumes Ed25519-signed `manifest.json` releases published by [../.github/workflows/release.yml](../.github/workflows/release.yml).

---

## Planned Structure

```text
desktop/
├── build/                   # Wails v3 config, icons, NSIS / macOS / Linux packaging templates
├── tray/                    # System tray menu, unread badge, Tray Sleep controller
├── notify/                  # Native OS notification bridge
├── updater/                 # Channel-aware silent installer apply & relaunch hooks
└── main.go                  # Single-instance lock, channel metadata, Wails v3 bootstrap
```

Once `desktop/build/config.yml` or `desktop/wails.json` is added, the desktop release matrix in [../.github/workflows/release.yml](../.github/workflows/release.yml) activates automatically.
