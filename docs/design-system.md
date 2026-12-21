# Design System — Crafted Warm Minimal

Lanner avoids harsh pure-black / neon-green stereotypes in favor of warm, low-fatigue surfaces, crisp 1px hairlines, restrained Jade/Emerald accents, and first-class bilingual Arabic/English typography.

---

## 1. Color Tokens

Canonical CSS custom properties live in `frontend/src/index.css` under `:root, [data-theme="obsidian"]` and `[data-theme="alabaster"]`, exposed to Tailwind CSS v4 via `@theme inline`.

### Dark Mode — **Warm Obsidian** (Default)

| Token | Value | Usage |
|---|---|---|
| `--color-canvas` | `#0f0f0e` | Main conversation canvas |
| `--color-rail` | `#1b1b18` | Elevated account rail surface (1.11:1 vs canvas) |
| `--color-sidebar` | `#1d1d1a` | Conversation list & right drawer surface (1.14:1 vs canvas) |
| `--color-surface` | `#262622` | Cards, popovers, drawers, secondary containers |
| `--color-surface-active` | `#2b2b26` | Active conversation row & selected tonal surface |
| `--color-surface-elevated` | `#2f2f2a` | Elevated menus, hover toolbars, modals, floating controls |
| `--color-surface-hover` | `rgba(255, 255, 255, 0.06)` | Hover state for interactive list items & controls |
| `--color-quote-inset` | `rgba(0, 0, 0, 0.26)` | Tinted inset surface for quoted replies & inline code tokens |
| `--color-hairline` | `rgba(255, 255, 255, 0.08)` | All 1px structural dividers & bubble/card outlines |
| `--color-hairline-strong` | `rgba(255, 255, 255, 0.14)` | Focused inputs, active modal rims |
| `--color-text-primary` | `#f5f3ee` | Primary message copy & titles |
| `--color-text-secondary` | `#b3aea5` | Previews, subtitles, metadata |
| `--color-text-muted` | `#a19b92` | Timestamps, placeholders, disabled icons (>=4.9:1 AA on all dark surfaces) |
| `--color-accent` | `#10b981` | Interactive Jade highlights, focus borders, online indicators |
| `--color-accent-solid` | `#047857` | High-contrast filled CTAs, Send button, unread badges (5.48:1 with `#ffffff`) |
| `--color-accent-bright` | `#34d399` | Bright/active highlights, focus rings |
| `--color-accent-text` | `#34d399` | High-contrast Jade foreground text & read checks on dark surfaces |
| `--color-accent-soft` | `rgba(16, 185, 129, 0.15)` | Active pills, selection highlights, unread chips |
| `--color-ochre` | `#d4a359` | Warm brass/ochre secondary accent (starred items, Work identity) |
| `--color-bubble-out` | `#153429` | Outgoing message bubble (1.42:1 vs canvas, warm Jade tint) |
| `--color-bubble-out-border` | `rgba(52, 211, 153, 0.2)` | Subtle hairline on outgoing bubble |
| `--color-bubble-out-meta` | `#89c7ad` | Hue-tinted timestamps, edited tags, and muted ticks inside outgoing bubbles |
| `--color-bubble-out-lit` | `#1a503e` | Outgoing bubble you were taken to, or are editing |
| `--color-bubble-in-lit` | `#20392e` | The same for an incoming bubble |
| `--color-bubble-in` | `#252521` | Incoming message bubble (1.25:1 vs canvas, subtle top specular edge) |
| `--color-warning` | `#fbbf24` | Reconnecting states, non-blocking warnings, update pills |
| `--color-danger` | `#f87171` | Destructive actions, failed delivery, error banners |
| `--color-glass` | `#1d1d1a` | Chat header, in-chat search & composer (same surface as the sidebar) |
| `--color-glass-border` | `rgba(255, 255, 255, 0.09)` | 1px hairline border on frosted glass bars |
| `--color-scrollbar-thumb` | `rgba(255, 255, 255, 0.14)` | Thin scrollbar thumb resting state |
| `--color-scrollbar-thumb-hover` | `rgba(255, 255, 255, 0.24)` | Thin scrollbar thumb hover state |

> **Obsidian Accent Usage:** Use `--color-accent-bright` (`#34d399`) for bright/active foreground highlights (active icons, links, read checks, focus cues) on dark surfaces, and `--color-accent-solid` (`#047857`) for filled buttons and unread count badges so white button/badge text consistently exceeds 4.5:1 WCAG AA contrast (5.48:1).

### Light Mode — **Warm Alabaster**

| Token | Value | Usage |
|---|---|---|
| `--color-canvas` | `#eeebe3` | Main conversation canvas (warm parchment paper) |
| `--color-rail` | `#ddd8cc` | Recessed account rail surface (1.19:1 vs canvas) |
| `--color-sidebar` | `#f9f8f5` | Conversation list & right drawer surface (1.12:1 vs canvas) |
| `--color-surface` | `#ffffff` | Cards, popovers, drawers, secondary containers (1.19:1 vs canvas) |
| `--color-surface-active` | `#eae6dc` | Active conversation row & selected tonal surface (1.17:1 vs sidebar) |
| `--color-surface-elevated` | `#ffffff` | Elevated cards, menus, modals, floating controls |
| `--color-surface-hover` | `rgba(17, 17, 16, 0.045)` | Hover state for interactive list items & controls |
| `--color-quote-inset` | `rgba(26, 25, 23, 0.05)` | Tinted inset surface for quoted replies & inline code tokens |
| `--color-hairline` | `#dfdacf` | All 1px structural dividers & bubble/card outlines |
| `--color-hairline-strong` | `#cfc9bc` | Focused inputs, active modal rims |
| `--color-text-primary` | `#1a1917` | Primary message copy & titles |
| `--color-text-secondary` | `#524e47` | Previews, subtitles, metadata |
| `--color-text-muted` | `#5b564e` | Timestamps, placeholders, disabled icons (>=5.1:1 AA on all light surfaces) |
| `--color-accent` | `#10b981` | Interactive Jade highlights, focus borders, online indicators |
| `--color-accent-solid` | `#047857` | High-contrast filled CTAs, Send button, unread badges (5.48:1 with `#ffffff`) |
| `--color-accent-bright` | `#34d399` | Secondary luminous emerald accent (subtle highlights) |
| `--color-accent-text` | `#045e44` | High-contrast deep Jade foreground text & read checks (>=5.49:1 on all light surfaces) |
| `--color-accent-soft` | `rgba(16, 185, 129, 0.13)` | Active pills, selection highlights, unread chips |
| `--color-ochre` | `#774c13` | High-contrast brass/ochre secondary accent (>=5.22:1 on all light surfaces) |
| `--color-bubble-out` | `#d2e5da` | Outgoing message bubble (1.10:1 vs canvas, celadon-sage stationery) |
| `--color-bubble-out-border` | `#b6d2c2` | Subtle hairline on outgoing bubble |
| `--color-bubble-out-meta` | `#21543f` | Hue-tinted timestamps, edited tags, and muted ticks inside outgoing bubbles |
| `--color-bubble-out-lit` | `#a5d6be` | Outgoing bubble you were taken to, or are editing |
| `--color-bubble-in-lit` | `#c3e6d5` | The same for an incoming bubble |
| `--color-bubble-in` | `#ffffff` | Incoming message bubble (1.19:1 vs canvas) |
| `--color-warning` | `#92400e` | Reconnecting states, non-blocking warnings, update pills |
| `--color-danger` | `#b91c1c` | Destructive actions, failed delivery, error banners |
| `--color-glass` | `rgb(249, 248, 245)` | Chat header, in-chat search & composer (same surface as the sidebar) |
| `--color-glass-border` | `rgba(26, 25, 23, 0.09)` | 1px hairline border on frosted glass bars |
| `--color-scrollbar-thumb` | `rgba(26, 25, 23, 0.16)` | Thin scrollbar thumb resting state |
| `--color-scrollbar-thumb-hover` | `rgba(26, 25, 23, 0.28)` | Thin scrollbar thumb hover state |

### Semantic & Status Summary
- **Success / Connected / Online:** `--color-accent` (`#10b981`) for fills/badges and light text/icons; `--color-accent-bright` (`#34d399`) for bright highlights/icons on Obsidian
- **Warning / Reconnecting / Update Pill:** `--color-warning` — `#d97706` (Alabaster) / `#fbbf24` (Obsidian)
- **Danger / Destructive / Failed:** `--color-danger` — `#dc2626` (Alabaster) / `#f87171` (Obsidian)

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
--font-serif: "Instrument Serif", Georgia, serif;
--font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
```

- Load **Plus Jakarta Sans** (400, 500, 600, 700) for Latin UI & copy.
- Load **IBM Plex Sans Arabic** (400, 500, 600, 700) for Arabic copy and mixed bidi harmony (visually balanced x-height and stroke weight alongside Plus Jakarta Sans).
- Fonts ship with the app through `@fontsource/*`; nothing is loaded from Google.
- Plus Jakarta Sans has a very narrow space (0.17 em), so `body` adds `word-spacing: 0.07rem`. Arabic, mono and serif text reset it.
- Load **Instrument Serif** (regular & italic) sparingly for editorial timeline date separators and quiet empty-state moments.
- Apply `font-variant-numeric: tabular-nums` to:
  - Message timestamps & day separators
  - Voice note elapsed / total durations and speed pills (`1×`, `1.25×`, `1.5×`, `2×`)
  - Unread count badges
  - Download / backup progress percentages

### Type Scale (5 intentional steps + 2 weights: `400`, `600`)
| Role | Size | Line Height | Weight |
|---|---|---|---|
| Empty-state editorial (`Instrument Serif`) | `18px` | `1.3` | `400` |
| Chat title / modal heading / date divider | `16px` | `1.2`–`1.4` | `600` (`400` serif divider) |
| Message body (LTR) / UI body / chat name | `14px` | `1.3`–`1.5` | `400` (`600` unread/active) |
| Message body (Arabic RTL) | `14.5px` | `1.65` | `400` |
| Secondary / previews / quotes / captions | `12.5px` | `1.35`–`1.5` | `400` (`600` selected tab) |
| Meta / timestamps / badges / `<kbd>` | `11px` | `1`–`1.2` | `400` / `600` (`tabular-nums`) |

Lucide icons standardize on `strokeWidth={1.65}` across all components. UI labels use sentence case.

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

## 4. Layout Proportions

```text
┌─────┬─────────────────┬──────────────────────────────────┬────────────────┐
│     │                 │              Header              │                │
│ 60  │   290–340px     │                                  │   300–340px    │
│ px  │                 │      Message Timeline            │   Slide-out    │
│     │  Conversation   │      (max-w ~780px centered      │   Right        │
│Rail │     List        │       or comfortable fill)       │   Drawer       │
│     │                 │                                  │  (optional)    │
│     │                 │  ░░░ Frosted Composer Dock ░░░░  │                │
└─────┴─────────────────┴──────────────────────────────────┴────────────────┘
```

- **Account Rail (`60px` wide):** Fixed vertical strip on the left with `--color-rail`, account squircle/circle buttons (unread badge rendered outside faded button for >=4.5:1 contrast), update indicator, backup health trigger, optional active slow-mo inspector toggle, and theme toggle pinned to the bottom.
- **Conversation List (`290px–340px`, resizable/responsive):** Search trigger (`Cmd/Ctrl+K`), filter tabs with gliding active pill (`All`, `Unread`, `Groups`, `Pinned`, `Archived`), and virtualized chat rows with unread Jade badges.
- **Main Chat Area (flex-1):**
  - **Header (`56px`):** One bar across the whole chat, on the sidebar's surface with a hairline below, level with the drawer's header. In-chat search opens as a second bar under it.
  - **Virtualized Timeline:** Messages scroll under the header and the composer. A message is at most `560px` wide, a photo `400px`. Reactions hang on the bubble's lower edge and show a number only from two up.
  - **Frosted Composer Dock (floating bottom pill/bar):** Positioned with ~12–16px inset from edges, housing attach, emoji/sticker, auto-growing `dir="auto"` input, reply/edit context banner, and morphing Send ↔ Voice Record action button.
- **Slide-out Right Drawer (`300px–340px`):** Opens smoothly for contact/group info, shared Media/Docs/Links tabs, starred messages, mute/pin/archive toggles, and per-chat JSON/HTML export.

---

## 5. Surfaces, Radii & Elevation

- **Radii:** `16px`–`18px` message bubbles (`6px` tight tail corner for grouped messages), `12px` cards/modals, `10px` list rows, `9999px` pills & avatars.
- **Elevation:** Prefer 1px hairlines (`--color-hairline`) over heavy drop shadows. Reserve soft, wide shadows strictly for floating header/composer docks, modals, command palette, and lightbox overlays.
- **Focus rings:** Visible `2px` `--color-accent-bright` (Obsidian) / `--color-accent` (Alabaster) outline with `2px` offset for keyboard navigation (`:focus-visible`).
