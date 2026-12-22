# Design System

A quiet messaging app with WhatsApp's habits: green, bubbles, a drawn wallpaper, ticks. The short version, with the reasons, is in [ui-redo.md](ui-redo.md).

---

## 1. Color Tokens

The values live in one place, `frontend/src/index.css`: `--c-*` under `[data-theme="obsidian"]` (dark, default) and `[data-theme="alabaster"]` (light), given to Tailwind through `@theme inline`. Use the Tailwind name; never write a colour in a component.

| Token | For |
|---|---|
| `bg`, `rail`, `panel`, `raised` | The conversation, the rail, lists and windows, things that lie on them |
| `hover`, `active`, `inset` | Pointed at, chosen, sunk in (quotes, fields) |
| `line` | 1px dividers |
| `ink`, `ink2`, `ink3` | Text: first, second, third (times, hints) |
| `green`, `green-ink` | A filled button or badge, and what is written on it |
| `green-text`, `green-soft` | Green words and icons, and the tint behind them |
| `in`, `out`, `out-meta` | Bubbles, and the time in your own ones |
| `star`, `danger` | Starred, and destructive or failed |

Green means "do this", "new" or "yours", nothing else. Text keeps 4.5:1 or more in both themes. The logo keeps its own green (`#10b981`) and is never recoloured.

### Per-Account Indicator Dots
Each linked account receives a calm, distinguishable dot color shown on the account rail, optional cross-account badges, and backup labels:

| Name | Hex |
|---|---|
| Jade (Default) | `#10B981` |
| Slate Blue | `#60A5FA` |
| Warm Ochre (Work) | `#D4A359` |
| Terracotta | `#E07A5F` |
| Muted Violet | `#A78BFA` |
| Teal | `#2DD4BF` |

Keep dots small (`6px–8px`) and bordered by the rail surface color when overlaying avatars so they never overwhelm the restrained palette.

---

## 2. Typography

### Font Stack
```css
--font-sans: "Plus Jakarta Sans", "IBM Plex Sans Arabic", system-ui, -apple-system, sans-serif;
--font-arabic: "IBM Plex Sans Arabic", "Plus Jakarta Sans", system-ui, sans-serif;
--font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
```

- Load **Plus Jakarta Sans** (400, 500, 600, 700) for Latin UI & copy.
- Load **IBM Plex Sans Arabic** (400, 500, 600, 700) for Arabic copy and mixed bidi harmony (visually balanced x-height and stroke weight alongside Plus Jakarta Sans).
- Fonts ship with the app through `@fontsource/*`; nothing is loaded from Google.
- Plus Jakarta Sans has a very narrow space (0.17 em), so `body` adds `word-spacing: 0.07rem`. Arabic, mono and serif text reset it.
- Apply `font-variant-numeric: tabular-nums` to:
  - Message timestamps & day separators
  - Voice note elapsed / total durations and speed pills (`1×`, `1.25×`, `1.5×`, `2×`)
  - Unread count badges
  - Download / backup progress percentages

### Type Scale (4 sizes, 2 weights: `400`, `600`)
| Role | Size |
|---|---|
| Page and window titles | `20px` / `600` |
| Messages, names, the message box | `15px` |
| Previews, secondary text, buttons | `14px` |
| Times, hints, small headings | `12px` |

Two places use `11px`: the time inside a bubble, and the length of a voice message, whose layout was picked by its owners.

Lucide icons use `strokeWidth={1.75}`. UI labels use sentence case and plain words.

### Avatar Earthy Swatches (`>= 5.29:1` vs `#F8F7F4` initials)
`#9E4F38` (terracotta), `#8A5E22` (ochre), `#366B56` (sage), `#625173` (plum), `#45617F` (slate), `#2D666D` (teal), `#66652F` (olive), `#8A4560` (rose). The colour comes from a hash of the chat id. Arabic names render a single connected glyph with `letter-spacing: 0`.

---

## 3. Automatic Per-Message RTL / LTR Bidi Rules

Lanner is designed for natural **English + Arabic** conversations (including mixed-language bubbles and code snippets).

1. **Detection algorithm (per text block):**
   - Scan characters skipping leading whitespace, punctuation, emoji, and neutral symbols.
   - Return `'rtl'` if the first strong Unicode directional character is Arabic/Hebrew (`\p{Script=Arabic}`, `\p{Script=Hebrew}`, or RTL presentation forms).
   - Otherwise return `'ltr'`.
   - Use this result to set `dir="rtl"` or `dir="ltr"` directly on the **message paragraph**, **quoted reply preview**, **caption**, and **search snippet** — never globally on the whole chat column.
2. **Bubble alignment stays sender-based:**
   - Outgoing messages always sit on the **trailing (right)** side in the LTR app shell; incoming messages sit on the **leading (left)** side. Only the **text direction and alignment inside the bubble** flip per message.
3. **Timestamps & receipts:**
   - Wrap timestamps/status icons in a `dir="ltr"` flex cluster so checkmarks and times (`14:08 ✓✓`) never invert inside RTL bubbles.
4. **Inputs & composer:**
   - Set `dir="auto"` on the message composer textarea and search input so typing Arabic flips smoothly while keeping toolbar buttons anchored consistently.
5. **Inline code & URLs:**
   - Always render `<code>`, phone numbers, and URLs with `unicode-bidi: isolate; direction: ltr;`.

---

## 4. Layout

- **Rail (`60px`):** the logo, chats, archive; below them hide list, theme, settings and the accounts.
- **List (`340px`):** search (chats and messages), filters, rows of `70px`. Archive and settings slide over it. It can be hidden (Ctrl+B).
- **Conversation:** header `60px`, messages, and the message box floating over the wallpaper. A photo is `340px` wide.
- **Details (`320px`):** slides in from the right.
- **Windows** (quick search, backups, updates) all use `components/ui/Dialog.tsx`.
- Under `760px` the list and the conversation take turns.

## 5. Surfaces and focus

- **Corners:** `12px` rows and fields, `16px` windows, round buttons and pictures.
- **Elevation:** space first, then a change of surface, then a hairline. Shadows only under what floats.
- **Focus:** a visible 2px green ring (`focus-ring`, `focus-ring-in`).
