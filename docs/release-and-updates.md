# Releases, Channels & Signed Auto-Updater

Lanner supports **side-by-side Stable and Canary installations** with cryptographically verified, zero-UAC (Windows) updates.

---

## 1. Release Channels (Side-by-Side Isolation)

| Property | Stable | Canary |
|---|---|---|
| **Display Name** | `Lanner` | `Lanner Canary` |
| **Bundle / App ID** | `com.lanner.stable` | `com.lanner.canary` |
| **Git Tag Format** | `vX.Y.Z` | `vX.Y.Z-canary.N` |
| **Install Location** | Per-user `Lanner` | Per-user `Lanner Canary` |
| **Data Directory** | `.../Lanner/` (`com.lanner.stable`) | `.../Lanner Canary/` (`com.lanner.canary`) |
| **Update Feed** | Latest non-prerelease GitHub Release | Latest prerelease matching `-canary` |
| **Default Behavior** | Recommended daily driver | Opt-in early testing |

Both channels can be installed and run **simultaneously** on the same machine without sharing databases, tray icons, single-instance locks, or updater state.

---

## 2. Platform Packaging Matrix

| OS | Architectures | Formats | Notes |
|---|---|---|---|
| **Windows** | `amd64` (future: `arm64`) | Per-user **NSIS installer** (`*-setup.exe`) + portable `.exe` | Per-user install under `%LOCALAPPDATA%\Programs\Lanner` enables silent `/S` upgrades with **no UAC prompt** |
| **macOS** | `arm64`, `amd64` | `.dmg`, `.app`, `.tar.gz` | `.dmg` for initial install; `.tar.gz` used for fast in-place updater replacement |
| **Linux** | `amd64` (future: `arm64`) | `.deb`, `.AppImage` | `.AppImage` swaps atomically; `.deb` uses package manager or guided install |

---

## 3. Signed `manifest.json` Schema

Every release publishes:
- Platform installer/archive assets
- `SHA256SUMS.txt`
- `manifest.json`
- `manifest.json.sig` (detached **Ed25519** signature over the raw bytes of `manifest.json`)

```json
{
  "schemaVersion": 1,
  "appId": "com.lanner.stable",
  "channel": "stable",
  "version": "1.2.0",
  "tag": "v1.2.0",
  "publishedAt": "2026-12-20T18:00:00Z",
  "minUpdaterVersion": "1.0.0",
  "notesMarkdown": "### Highlights\n- Faster FTS5 Arabic search\n- Reduced Tray Sleep RAM",
  "assets": [
    {
      "file": "Lanner-1.2.0-windows-amd64-setup.exe",
      "os": "windows",
      "arch": "amd64",
      "kind": "nsis",
      "size": 14820352,
      "sha256": "<64-hex-sha256>"
    }
  ]
}
```

### Trust Model
- The **Ed25519 public key** is embedded directly in the Go binary (`desktop/` / updater package).
- The **Ed25519 private key** lives strictly in GitHub Actions secret `LANNER_UPDATER_ED25519_KEY`.
- The updater **refuses** to apply any artifact if:
  1. `manifest.json.sig` fails Ed25519 verification,
  2. `appId` or `channel` does not match the running binary,
  3. version is not strictly newer than the running version (anti-downgrade), or
  4. the downloaded file's **SHA-256** digest or byte size does not match `manifest.json`.

---

## 4. End-to-End Update Flow

```text
1. Check       Background check on launch + periodic interval (or manual click)
     │
     ▼
2. Update Pill Restrained pill appears in the UI when a newer verified version exists
     │
     ▼
3. Changelog   User clicks pill → Changelog modal shows version, channel & release notes
     │
     ▼
4. Download    User confirms → Streams asset with live progress (`update.progress` event)
     │
     ▼
5. Verify      Validate exact size + SHA-256 digest + Ed25519 signature of manifest.json
     │
     ▼
6. WAL Flush   Close active whatsmeow loops cleanly; run `PRAGMA wal_checkpoint(TRUNCATE)`
     │         on every account's `messages.db` and `whatsmeow.db`
     ▼
7. Apply       • Windows: spawn NSIS installer with `/S` (per-user, no UAC)
     │         • macOS:   extract `.tar.gz` and atomically swap `.app` bundle
     │         • Linux:   atomically swap `.AppImage` (or prompt `.deb` install)
     ▼
8. Relaunch    Updated binary starts automatically and restores previous window/account state
```

### Rollback & Safety
- Keep the previous installer/bundle backup until the new binary completes its first healthy bootstrap, cleaning it up automatically afterward.
- Never apply updates silently while a backup or export job is mid-flight; wait for completion or prompt the user.
- Checksum or signature failures delete the temporary download immediately and surface a clear retryable error.
