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
- **List (`340px`, 260 to 520 by dragging its edge):** search (chats and messages), filters, rows of `70px`. Archive and settings slide over it. It can be hidden (Ctrl+B).
- **Conversation:** header `60px`, messages, and the message box floating over the wallpaper. A photo is `340px` wide.
- **Details (`320px`):** slides in from the right.
- **Windows** (quick search, backups, updates) all use `components/ui/Dialog.tsx`.
- Under `760px` the list and the conversation take turns.

### Long texts
A message can have 65,000 characters, and anybody can send one. Ten of them once stopped the window for 14 seconds.
So a text is cut (`lib/shorten.ts`: 700 characters or 24 lines) **before** anything reads it: direction, marks, links,
names, layout. "Read more" adds 3,000 characters at a time. One-line previews and notifications use the first 300.
In the message box, over 5,000 characters, the browser draws its own cursor.

## 5. Surfaces and focus

- **Corners:** `12px` rows and fields, `16px` windows, round buttons and pictures.
- **Elevation:** space first, then a change of surface, then a hairline. Shadows only under what floats.
- **Focus:** a visible 2px green ring (`focus-ring`, `focus-ring-in`).

**A file with a picture of itself looks like a photo.** The top of its first page fills the bubble; name, pages and size stand under it. PDFs, text and code, and photos sent as files get one when they are attached (`lib/filePreview.ts`), as WhatsApp does it: the chat itself never opens a file. Anything else, and a locked or broken PDF, stays a plain row.

**Voice messages.** One plays at a time, whatever is on screen: the sound belongs to the app (`VoiceSound`), the bubble and the player on top only show it. A call, a photo or video in front, a sticker's sound and a recording pause it. At its end the next one plays if the same person sent it right after and it wasn't heard yet.
Speed belongs to a message: its button changes that one alone, and it is remembered. The others take their chat's speed (details), or the one for all (settings).
**Recording:** Space held records, let go pauses (at the end of the word that is being said, after a gap of 160 ms and never later than 1.2 s), held again goes on; a tap goes on without holding. While it is paused the microphone is off. Enter sends, Esc throws away.

**Photos, videos and GIFs fill their bubble.** No frame: the bubble's rounded corners cut the picture, and it meets a caption in a straight line. These bubbles have no tail. A name, "Forwarded" or a quote stands above it on the bubble's colour. In the light theme a hair of shadow keeps a pale photo off the pale chat.

**A sticker with sound shows a crossed-out speaker** until it is pressed, so nobody expects or fears a sound.

**Names in a group.** Ten colours (`lib/nameColours.ts`), given per group: two people share one only when all ten are taken, and nobody changes colour while Lanner is open. Each is 4.5:1 or more on the incoming bubble in both themes.

**Search marks.** What was searched for is marked in the result and in the messages, every word, in any Arabic spelling (`lib/findWords.ts`). In the messages the browser paints it (CSS Custom Highlight API, `useFoundWords.ts`); the result one stands at is stronger. It goes when the search closes or something is written.

**Communities.** The groups of a community share one row in the list, where the newest of them would be. It has a square picture, so it isn't taken for a chat. Folded it shows the newest message with the group's name and all unread together (muted groups count only when nothing else is new); open, each group shows its own. One group alone and pinned groups keep their own rows. Under the other filters, in the archive and in a search, where groups stand alone, a small label names the community. What was open stays open.

**Chats moved by hand.** A row is dragged with the mouse to where it should be, or sent to the bottom from its menu. It stays there when a message comes: only its number and time change, and the others rise past it. Pinned chats change places among themselves, a community moves as one row, and its groups move inside it. Two small arrows mark a moved row, and "Back to normal order" in its menu (or dragging it to where it belongs) undoes it. Esc while dragging puts it back. The place is kept on this computer, by account (`lib/moved.ts`); the phone knows nothing of it. `STAYS_WHEN_A_MESSAGE_COMES = false` there makes a chat rise again with its next message.

## 6. Menus

A right-click menu is a short way to what is likely now. It is not a list of everything the app can do.

1. **Likely now, or it stays out.** A setting (voice message speed) or something done once a year (block, clear) belongs in the details.
2. **At most nine items**, usually six to eight, in **three groups or fewer** (a message has one more line, under the reactions).
3. **Order:** answer it, take it along, keep it, remove it. What is used most comes first, what removes something last and in red.
4. **What does not apply is left out**, never grey.
5. **One item for one wish.** "Copy" copies what was pointed at: the link, the photo or the text. "Delete for everyone" is one click on your own message (up to two days old); only for you is in the bar that "Select" opens.
6. **One level of submenus**, only for choices of one kind (how long, which label). About five items; the labels are the person's own list.
7. **Never the only way.** Everything in a menu can be reached with something that is visible: the details, the bar that "Select messages" opens, the viewer, or the time on a message (message info). Without a mouse, Alt M goes to the messages, the arrows move and Enter opens the menu.
8. **Wording:** a verb, no "the" or "this", and "…" when something is asked first. No shortcuts in the menu; they are in Settings.
9. **What the two chat menus are about:** in the list it is the chat's place there; at the top of an open chat it is what is in it.

### Listening before sending

Paused, the line of the recording becomes the whole recording, with a play button where the red light was. A click goes to that place. Space stops the sound first, and only then records again; Esc takes one step at a time too. It plays a copy, never into the recording, and stops for a call, another voice message, sending or another chat.

### Word, Excel and PowerPoint

Only the picture that the program put into the file is shown. Of 61 real files looked at, 5 had one (all from Office on a Mac), so most stay a plain row. Drawing the page in the browser comes out wrong too often to pass for the file.

### Suggestions while typing

`@` in a group lists its people, who wrote last first, then `all` (more than 32 people: only for admins). `:` on its own lists the emoji you use, and letters narrow it down. After `:` alone or with one letter nothing is chosen, so Enter still sends (`:D` stays `:D`). Stuck to a word (`like this:`) it is only a colon. Arrows choose, Enter or Tab puts it in, Esc shuts only the list, Ctrl Z takes it back. Accents, case and the spellings of alef don't matter. Nothing opens in a private chat, an email address, a time or a web address.

### Deleting

- **For everyone asks once, in the same place.** The first click turns the item into "Sure? Click again", the second deletes; closing the menu forgets it, and a double click counts as one. Then it happens at once: a wait for "Undo" would leave the message readable in the seconds that matter.
- **The way back is where the message was.** "You deleted this message" has **Write again** (the text returns to the message box, before what is typed there) or **Send again** (poll). Photos, voice messages and other files have no way back: they are deleted from the disk with their message. It works until the app is closed, and is never stored.
- **For me** can be undone for six seconds; WhatsApp is told after that.

Sources: [Apple, context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus) and [menus](https://developer.apple.com/design/human-interface-guidelines/menus) (relevance, few items, about three groups, one level, hide what doesn't apply, no shortcuts); [Microsoft](https://learn.microsoft.com/en-us/windows/win32/uxguide/cmd-menus) (never the only way, "…", groups of seven or fewer); [GNOME](https://developer.gnome.org/hig/patterns/controls/menus.html) (3 to 12 items, submenus 3 to 6); [NN/g](https://www.nngroup.com/articles/contextual-menus-guidelines/) (secondary actions, a visible trigger, no mixing of unrelated things). Signal Desktop's own message menu was read for comparison: it also has a single Delete.

## Emoji window

All emoji up to version 17 (`frontend/src/data/emoji.json`), in nine groups, with a search and one skin colour for all that take one. New ones are only offered where they can be drawn: each is drawn once on a small canvas, and an empty box or loose parts leave it out (`frontend/src/lib/emojiList.ts`). An emoji that the person's own font lacks comes from the computer.

## Start

The bar under the filters has four steps that really happen: Lanner itself, the connection to it, the account, the chats (`frontend/src/lib/starting.ts`). Each is as wide as the time it took at the last start on this computer, and the bar never enters a step before it began. "About N seconds left" is only said when the last start is known, and "Longer than last time" when that is over. Never a percentage.

## Photo editor

Draw, highlight, arrow, box, hide, write. Ctrl and the wheel zoom at the pointer, the wheel or Space and dragging moves, Ctrl 0 shows all of it. A pen is as thick on the screen as its button says, also close up. "Hide" puts the mean of forty squares over the photo in place of what was there; it is part of the picture that is sent, and the original isn't.

## Emoji from a file

Lanner shows the computer's own emoji, unless the person chooses a font file in Settings > Emoji (`frontend/src/lib/emojiFont.ts`). The file is copied into the app's own storage on that computer. Such fonts belong to others: none is ever in this repository, the installer, the website or a test page (`.gitignore` keeps them out). Only emoji use it; digits, © and ™ stay in the text font. Firefox can't draw fonts made of bitmaps, the installed app and Chrome can.

### Marks in the message box

`*bold*`, `_italic_`, `~struck~`, `` `code` ``, quotes, lists and links are shown while they are written, with the marks pale. The box stays an ordinary `<textarea>` with its own cursor, undo and paste; its letters are hidden and the same text is drawn over them (`composer/LiveMarks.tsx`). So no look there may change how wide a letter is: bold is a thicker outline, code keeps the font. Texts over 5,000 characters stay plain.

### Behind a photo or a PDF

`.behind` lays `--c-behind` over Lanner, so the chat stays there, only darker, in both themes. The top and bottom edges are darker still, where the viewer's own words and buttons are. A click beside the picture or the page closes it (`lib/clickBeside.ts`); a drag that ends there doesn't.

### A file on its way

The bubble is there at once. A photo, video or GIF is blurry and gets sharp as it goes out, with a ring and the percent in its middle (`Focus`; a blurred copy of the small picture lies over it and gives way, only its opacity changes). A file has the ring in the place of its arrow, and says "11 MB of 20 MB" (`Ring`, `Facts`; all in `chat/OnItsWay.tsx`). A voice message's bars fill from left to right (`VoiceFar`). A sticker is only pale. What it shows is measured (`message.progress`), and the last bit waits for WhatsApp's answer. When it fails the ring goes, it never closes. A file that comes from WhatsApp for the first time does the same, whatever asked for it: a photo in view, a video or PDF that is opened, a file that is saved. The windows for photos, videos and PDFs lie over the bubble and say the percent. One that is here already does neither. A long file name takes two lines and then ends in dots.

### Sounds

Four, all short and quiet: a message goes out, one comes into the open chat, one isn’t sent, and a notification. None when recording starts: the microphone would hear it. None into a recording, a call or a voice message, and none for muted chats. Several in a row from one side are one turn: only the first is heard, until the other side answers or five minutes pass (`beginsTurn`, in `lib/sounds.ts` and in `desktop/notify/turns.go` for notifications, where looking into Lanner ends the turn too). Each has its own switch in Settings, Sounds. The first two start together with their bubble (`bubbleComes`), so the loudest part is heard as it lands. They are pops made with the mouth, recorded for Lanner and only cleaned: one, another, both after each other, and one backwards when it failed.
