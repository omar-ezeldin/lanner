<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/readme/hero-night-still.webp" />
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/hero-day-still.webp" />
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/hero-night.webp" />
  <img src="docs/readme/hero-day.webp" alt="Lanner. A falcon flies across the name, low over green hills." width="100%" />
</picture>

# There before you blink.

An independent app for WhatsApp on Windows, named after a falcon.<br />
Your chats open at once, stay on your computer, and nobody sees you read them.

[**Download for Windows**](https://github.com/omar-ezeldin/lanner/releases) &nbsp;·&nbsp; [Website](https://omar-ezeldin.github.io/lanner/) &nbsp;·&nbsp; [What’s in it](#everything-lands-in-one-place) &nbsp;·&nbsp; [What it can’t do](#what-it-cant-do) &nbsp;·&nbsp; [How it’s built](#how-its-built)

<br />

<img src="docs/readme/app.webp" alt="Lanner in use: a chat opens, a message is written and sent, a photo opens out of its message and goes back, and the whole window turns from dark to light and back." width="100%" />

<sub>Filmed in the app itself, with made-up people.</sub>

</div>

<br />

## Read it. Say nothing.

Someone writes. You read it. On their phone it stays at “delivered”.

**No blue ticks. No “online”. No “typing”.** That’s how Lanner starts. Two switches under Privacy turn it off.

<br />

## Everything lands in one place

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/groups.webp" alt="A group chat in Lanner" /><br />
      <b>Groups and communities</b><br />
      Make one, join one with a link, change its name and its rules.
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/channels.webp" alt="The channels page in Lanner" /><br />
      <b>Channels</b><br />
      On a page of their own. They never sit between your chats.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/status.webp" alt="A status in Lanner" /><br />
      <b>Status</b><br />
      Watch, answer, or post your own.
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/day.webp" alt="Lanner in its light theme" /><br />
      <b>By day</b><br />
      The same app with the light on.
    </td>
  </tr>
</table>

- **Arabic and English in the same chat**, each message its own way round.
- **Several accounts** side by side, each with its own database.
- **Answer from the notification**, on whichever screen you’re looking at.
- **Voice messages and videos wait for Bluetooth headphones**, so picture and sound stay together.
- **What opens also closes.** Every movement has its way back, and all of them stand still when Windows asks for less motion.
- **It updates itself** when you close it.

<br />

## Put it on your computer

1. Take the newest `…-windows-amd64-setup.exe` from [**Releases**](https://github.com/omar-ezeldin/lanner/releases).
2. Windows warns you the first time, because Lanner has no certificate yet: **More info**, then **Run anyway**.
3. Scan the code with your phone. Your old chats come along.

For now there is only **Lanner Canary**, the version that gets every change first. When **Lanner** itself comes out, the two live beside each other, each with its own chats and settings.

<br />

## What it can’t do

- **Calls.** Your phone still has to ring.
- **Photos to be seen once.** They open on your phone only.
- **Mac, Linux, phones.** Windows only for now.
- **Promise you anything.** It’s early, and WhatsApp doesn’t support apps like this one. **It may block a number that uses one.**

<br />

## How it’s built

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/built-night.svg" />
  <img src="docs/readme/built-day.svg" alt="WhatsApp talks to the engine on your computer, written in Go. The engine keeps one SQLite database per account and speaks with the window, made with React, through one contract. A Wails shell holds the window, the tray, notifications and updates." width="100%" />
</picture>

There’s no Lanner server in that picture, because there is none.

The window knows the engine only through [one contract](docs/contracts.md). Behind it can stand the real engine or a made-up one, so the whole app also runs in a browser, without a phone and without anybody’s chats:

```bash
pnpm install
pnpm dev          # the app with made-up chats
```

<details>
<summary><b>Everything else for people who want to work on it</b></summary>

<br />

You need **Node.js 22+** and **pnpm 10+**; for the engine and the shell also **Go 1.26+**.

```bash
pnpm typecheck
pnpm test
pnpm build

cd backend && go vet ./... && go test ./...
```

| Folder | What’s in it |
|---|---|
| `frontend/` | The window: React 19, TypeScript, Vite, Tailwind CSS, Zustand, `motion` |
| `backend/` | The engine: Go, `whatsmeow`, SQLite with full-text search |
| `desktop/` | The shell: Wails v3, tray, notifications, installer, updater |
| `site/` | The website, and the falcon |
| `docs/` | How it all works, and why |

| Read | About |
|---|---|
| [AGENTS.md](AGENTS.md) | The rules of the house, for people and for AI agents |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Branches, tests, commits |
| [Architecture](docs/architecture.md) | What runs where |
| [Contracts](docs/contracts.md) | Every call and event between window and engine |
| [Design](docs/design-system.md) · [Motion](docs/motion.md) | Colours, type, right-to-left, springs |
| [Database](docs/database.md) | What is kept, and how it’s backed up |
| [Releases and updates](docs/release-and-updates.md) | Channels, signing, the updater |
| Decisions | [Go, Wails, React](docs/adr/001-go-wails-react.md) · [Transport and tray](docs/adr/002-transport-and-tray-sleep.md) · [Accounts and backups](docs/adr/003-multi-account-and-backup.md) · [Releases](docs/adr/004-release-and-updater.md) |

The pictures at the top are made by [`docs/readme/make.mjs`](docs/readme/make.mjs).

</details>

<br />

---

<div align="center">
<sub>Lanner is independent. It isn’t made, approved or supported by WhatsApp or Meta.</sub>

<sub><a href="LICENSE">MIT</a> © 2026 Omar Ezzeldin</sub>

</div>
