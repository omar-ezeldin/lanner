# ADR 004: Dual Release Channels & Ed25519-Signed Auto-Updater

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Desktop messaging apps need fast, trustworthy updates without interrupting users with elevated UAC prompts on Windows or letting experimental builds corrupt daily-driver message databases.

## Decision

1. **Side-by-side Stable & Canary channels:**
   - Stable: `Lanner` (`com.lanner.stable`), tags `vX.Y.Z`.
   - Canary: `Lanner Canary` (`com.lanner.canary`), tags `vX.Y.Z-canary.N`.
   - Completely separate install directories, data directories, single-instance locks, and update feeds.
2. **Zero-UAC Windows updates:** Ship per-user NSIS installers supporting silent `/S` upgrades under `%LOCALAPPDATA%\Programs\Lanner`.
3. **Cross-platform packaging:** Windows NSIS (`.exe`), macOS (`.dmg`, `.app`, `.tar.gz`), Linux (`.deb`, `.AppImage`).
4. **Cryptographically signed manifests:** Every release publishes `manifest.json` + detached **Ed25519** signature (`manifest.json.sig`). The updater verifies the signature, matching `appId`/`channel`, anti-downgrade version ordering, and exact SHA-256 + file size before flushing SQLite WAL (`PRAGMA wal_checkpoint(TRUNCATE)`), applying the update, and relaunching.

## Consequences

### Positive
- Contributors and power users can test Canary alongside Stable safely.
- Users get seamless, silent updates without administrator prompts on Windows.
- Compromised mirrors or truncated downloads cannot install tampered binaries.
- Flushing WAL prior to replacement eliminates post-update database recovery delays.

### Negative / Trade-offs
- Requires careful management of `LANNER_UPDATER_ED25519_KEY` in GitHub Secrets and a documented key-rotation procedure if the signing key is ever replaced.
- macOS code signing / notarization secrets will be needed in Phase 3 for Gatekeeper-smooth installs outside developer machines.
