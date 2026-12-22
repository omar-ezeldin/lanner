# Lanner for the desktop

A Wails v3 window around the screens in `frontend/`, with an updater behind it. Windows only so far, with the engine from `backend/` built in.

| Where | What |
|---|---|
| `main.go` | the window, one instance only, the calls the screens make (`/api/updater`, `/api/desktop`) |
| `tray.go`, `notify/`, `settings.go` | running without a window, notifications, and what was chosen about them |
| `files.go`, `handover/` | opening and saving files of messages: which kinds may be opened, the copy that is opened, the mark "from the internet" |
| `updater/` | finds, checks, downloads and installs new versions |
| `cmd/release/` | makes the key, writes and signs the list of a release |
| `packaging/` | icon, Windows details, the installer |
| `build.sh` | builds app and installer on Linux: `desktop/build.sh 0.1.0-canary.1` (needs Go, Node, NSIS) |

How updates and releases work: [../docs/release-and-updates.md](../docs/release-and-updates.md).
Not built yet: macOS, Linux.
