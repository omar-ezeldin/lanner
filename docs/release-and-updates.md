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

**Who notifies.** When both run with the same WhatsApp account, only Lanner does. It holds a named mutex for each connected account (`desktop/turns`) while its notifications are on; Canary looks for it before every notification. If Lanner is closed, offline, not linked or has notifications off, Canary notifies as usual. Canary's Settings → Notifications → "Notify beside Lanner too" makes both tell.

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

## 4. How an update goes (Windows, built)

1. **Look**: 5 seconds after the start, then every hour, or when somebody presses Check again.
2. **Check**: the signature of `manifest.json`, the app, the channel, and that the version is strictly newer.
3. **Download**: by itself, into `%LOCALAPPDATA%\<name>\update`. Size and SHA-256 must fit, and are checked again right before it runs.
4. **Install**: quietly when Lanner is closed, or at once with "Restart to update". A card at the foot of the chat list says when it is ready (`notice/UpdateReady.tsx`); put away, it is quiet for 24 hours, also for newer versions. The installer waits up to 15 seconds for the program to end; after five it asks a Lanner without a window to end (`--quit`). "Quit" beside the clock installs too.

The code is `desktop/updater` (tests beside it) and `desktop/packaging/windows/installer.nsi`.
macOS and Linux are not built yet. Before real accounts are wired in, closing must also finish the
databases (`PRAGMA wal_checkpoint(TRUNCATE)`) before the installer starts.

## 5. Making a release

```bash
git tag -a v0.1.0-canary.1     # the message is what people read under "New in"
git push origin v0.1.0-canary.1
```

`.github/workflows/release.yml` tests, builds, signs and publishes. It stops when the secret
`LANNER_UPDATER_ED25519_KEY` is missing or doesn't belong to `desktop/updater.pub`.
**Lose that key and no installed Lanner can update itself again**: everybody would have to install by hand.

The installer has no Windows certificate, so SmartScreen warns at the first install:
"More info", then "Run anyway". Updates after that don't ask.

### Rollback & Safety
- Keep the previous installer/bundle backup until the new binary completes its first healthy bootstrap, cleaning it up automatically afterward.
- Never apply updates silently while a backup or export job is mid-flight; wait for completion or prompt the user.
- Checksum or signature failures delete the temporary download immediately and surface a clear retryable error.

## How the installer swaps the program

The new program is written beside the old one (`Lanner Canary.exe.new`) and takes its place in one step (`MoveFileEx` with replace). There is a whole program under the right name at every moment. The step fails while Lanner runs or a virus scanner still reads a file; it is tried for 30 seconds. After 5 seconds a Lanner that is still open is asked to end, and comes back afterwards. If it never works, the old version stays as it was, the installer ends with code 2, and "Restart to update" opens the old one again. Two installers wait for each other.

Up to canary.10 the old program was deleted first and the rename after it wasn't checked: a scanner at the wrong moment left only the `.exe.new`. Running any newer installer repairs that; the chats are in another folder and are never touched.
