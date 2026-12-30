# Motion System

Lanner uses **`motion/react`** with calm, physical springs tuned for daily desktop use — fast enough never to waste time, smooth enough to feel crafted.

---

## 1. Core Principles

1. **Global reduced-motion respect:** Wrap the app root in:
   ```tsx
   <MotionConfig reducedMotion="user">
     {/* app */}
   </MotionConfig>
   ```
   When the OS requests reduced motion, spring displacements collapse to instant or gentle cross-fades.
2. **GPU-composited properties only:** Animate exclusively `transform` (`x`, `y`, `scale`, `rotate`), `opacity`, and (sparingly) `clip-path`.
   - **Never** animate `width`, `height`, `top`, `left`, `margin`, `padding`, or live `filter: blur()` during continuous scroll or list transitions.
   - Use `layout` / `layoutId` carefully on small chrome elements (pills, dots, thumbnails), never across hundreds of virtualized rows.
3. **CSS keyframes for message rows:** Anything repeated per message (toolbar, arrival) uses the keyframes in `frontend/src/index.css`, not `motion` components: they cost nothing until they run and play on the compositor. Durations are multiplied by `--slow`, which the Motion Inspector sets to 4.
4. **Centralized spring tokens:** Every spring config lives in `frontend/src/motion/springs.ts`. Do **not** hardcode inline `{ stiffness, damping, mass }` objects in feature components.

---

## 2. Spring Tokens (`frontend/src/motion/springs.ts`)

| Token | Intended Feel | Typical Use Cases |
|---|---|---|
| `SPRING_SNAPPY` | Crisp, zero-wobble tactile response | Buttons, pills, toggles, active rail/filter indicators, voice speed pill |
| `SPRING_FLUID` | Smooth, confident spatial travel | Active chat highlight glide, panes, drawers, layout morphs, composer dock states, command palette |
| `SPRING_GENTLE` | Calm, settled arrival | Overlays, photo → lightbox zoom, message arrivals, theme transitions, update pill |
| `SPRING_BOUNCE` | Playful tactile rebound | Reactions, unread badges, confirmation pops |

Authoritative definitions in `frontend/src/motion/springs.ts`:
```ts
export const SLOW_MO_FACTOR = 4; // 0.25x speed for Motion Inspector (/slowmo)

// GLIDE: 260 ms tween for parts that must travel together. EXIT: 140 ms, for everything that leaves.
// All springs also set restDelta 0.001 and restSpeed 0.01, or they stop up to half a pixel short and jump.
export const SPRING_SNAPPY = { type: 'spring', stiffness: 520, damping: 38, mass: 0.9 } as const;
export const SPRING_FLUID  = { type: 'spring', stiffness: 340, damping: 31, mass: 1 } as const;
export const SPRING_GENTLE = { type: 'spring', stiffness: 210, damping: 26, mass: 1.05 } as const;
export const SPRING_BOUNCE = { type: 'spring', stiffness: 420, damping: 19, mass: 0.85 } as const;
```

Use `scaleTransitionForSlowMo(transition, slowMo, factor)` when wiring slow-motion support; for damped harmonic oscillators it divides `stiffness` by `s²` and `damping` by `s` so the exact damping ratio and overshoot shape are preserved at `0.25x` speed.

---

## 3. `layoutId` Registry

Every `layoutId` in the codebase **must** be registered in this table. Update this doc in the same PR whenever a `layoutId` is added, renamed, or removed.

None at the moment. The filters, rows and panes move with `transform` instead, which needs no shared element.

---

## 4. Signature Interactions

> **Undo plays backwards.** What has an animation when you do it has the matching one when you undo it: it leaves the way it came, a little faster, and turns round from where it is if you change your mind halfway. Neither may hold up a click or a key.

- **Send-flight:** The list is scrolled to its end in the layout phase, before the first paint, then the whole list glides from its old place to the new one (`transform` on the list's content, 260 ms) while the new bubble fades and grows in from its own corner (`message-arrive`). Only a message that arrives now moves: opening or switching chats is complete and still.
- **Going far in a chat** (the round button, sending, a quote, a search result): the list jumps to 0.6 of a window before the place and glides only that last bit (260 ms), never past everything in between. Sending always goes to the end, also while a photo or a recording is still handed over.
- **New messages:** a line with their number stands above the first one, still from the first frame. A chat opens at its end; only when the new ones don't all fit on the screen it opens at that line. The round button counts what came in below what has been seen, and goes to the line first if that is still further down. The line goes when another chat is opened or something is sent.
- **Somebody writes or records:** a bubble with three dots, of which the last always jumps over the others, or a microphone and moving bars, comes in under the last message (`TypingBubble`). It is room below the list, not a row, so the list glides for it as for the reply strip, and nothing moves for a reader further up. When the message comes, it opens from that size at the same corner while the dots fade into its content (`motion/growFrom.ts`, one `clip-path` with the tail as part of the outline, 260 ms, no `layoutId`); a sticker only fades over. If they stop, it waits 700 ms, because "stopped" often comes just before the message, then fades. In a group the pictures of those who write stand left of it, three at most and "+2"; they come and go with a scale, the bubble makes room by `x`, and the message slides from there to its place beside its own picture while it opens. The room over the dots is as much as under them. With reduced motion the dots rest and the message fades in.
- **Lanner's own notifications**: a card slides in from its side of the screen, a pill from its edge (`SPRING_FLUID`), and back the same way in 160 ms. Resting on a card for 180 ms opens the answer, so nothing moves under a mouse on its way to Close.
- **A PDF** fades in over the window while its pages rise 28 px (`SPRING_FLUID`), and goes back the same way in 160 ms. Zooming doesn't move: the middle of the page stays in the middle.
- **Settings pages** come in from the right over the Settings page, which itself came from the left, and go back there.
- **Voice player:** comes down from under the header when the message that plays leaves the screen, and goes back up when it can be seen again. The messages make room for it only once nobody scrolls, and keep their places.
- **Recording:** the line begins empty. The voice comes in at the right end as bars (a dot where nothing is heard) and the row moves left with the time, its beginning in front, on a canvas (`RecordingLine`). With reduced motion it steps twice a second.
- **Chat list:** When one chat changes place, arrives or leaves (pin, archive, a new message), the rows travel to their new places and the chat fades in or out (`useListShift`). A community that opens or folds is a curtain: its groups stand still while the rows under them slide down to show them, or up to cover them. Another filter, a search or another account stays instant.
- **Message you were taken to:** Bubble and tail change colour together (`bubble-lit`).
- **Reply / edit strip:** Takes its full height in one step and slides up from behind the message box (`useSlidePresence`), while the message list glides by the same distance on the same frame. On its way out it no longer takes up room.
- **Voice speed:** a wheel with the three speeds in a button of fixed size; it rolls up, and back down from 2× to 1×.
- **Photo viewer:** photos lie side by side; next and previous move the row (320 ms), and back is the reverse. The wheel zooms at the pointer (1 to 6 times) and dragging moves the photo, both without easing; a click, a key and the button glide (260 ms). Its edges stop at the edges of the room. Closed while it is close, it flies back from what was seen.
- **Emoji, stickers, GIFs:** lie side by side in one window; the row slides to the chosen one and back.
- **GIFs:** run only in view and while the window is looked at; with reduced motion they wait for a press.
- **Video player:** the bar follows the video every frame, and a jump glides. The controls sink away after 2.5 s of rest and come back the same way.
- **Drawing on a photo:** the photo grows out of its small picture and goes back into it. The pen writes straight into the picture; undo and redo fade a mark out and in.
- **Voice progress:** The played bars show through a window that slides over them. The line is one long browser animation (`motion/useVoiceProgress.ts`), so it glides between pixels; a click makes it slide there. Pausing keeps the place.
- **Text cursor:** slides to its next place in 90 ms and blinks softly (`ui/Caret.tsx`), in every text field. A password that is hidden keeps the browser's own.
- **Message buttons:** React and Forward beside the bubble that is pointed at, never on top of it.
- **Menus and pickers:** grow out of what opened them and shrink back into it (`usePopPresence`).
- **Menus beside a menu** (Mute, Labels): grow out of their item, on the side with room (`ui/SubMenu.tsx`).
- **Deleted for me, chat cleared:** the messages shrink and fade where they stand (150 ms), then the others close the gap. Undo brings them in like new ones and the others make room.
- **Choosing messages:** the ticks come in and incoming bubbles move 34 px aside; the bar rises where the message box sinks. The same way back.
- **Sticker with a sound:** grows to 1.08 while it is heard, and back.
- **Call window:** grows out of the top right corner and goes back into it; large and small change into each other from the same corner. Rings go out from the picture until somebody answers. Dragging follows the pointer with no animation.
- **Pinned message:** its bar slides out from behind the header. The text under it stays where it is.
- **Windows and quick search:** fade in, rise 12 px and take the same way back (`ui/Dialog.tsx`). The focus is inside from the first frame and goes back at once on closing.
- **List and details:** slide their full width from the edge. The conversation changes width in one step and `usePaneShift` lets its content travel from the old place (FLIP). The header and the message box are the only elements whose `width` is animated. Somebody's profile (`drawer/PersonPage.tsx`) uses the details' panel: over open details it slides in alone, otherwise it comes in with the panel, already in place.
- **Pages over the list** (new chat, settings, archive): slide over it and back.
- **Theme:** a circle opens from the button that was pressed, and closes into it on the way back (`playReveal`).
- **One icon for another** (play and pause, send and record): `ui/Swap.tsx`.

---

## 5. `0.25x` Motion Inspector (`/slowmo`)

To catch subtle frame drops, overshoot, misaligned `layoutId` anchors, or clipping during development, Lanner includes a **`0.25x` Motion Inspector**:

- **How to enable:**
  - Settings > Slow animations, `/slowmo` in quick search, or open the app at `/slowmo`.
- **What it does:**
  - Scales transition durations / spring time scale down to **`0.25x`** speed so micro-interactions can be inspected visually frame by frame.
  - Shows a small note with a button that turns it off.
- **Rules:**
  - Slow-motion mode must be strictly disabled or unobtrusive in default production user sessions unless explicitly invoked.
  - Use it alongside Playwright visual checks whenever tuning springs or adding a new `layoutId`.

## The highlight in the chat list

One highlight (`useSlidingHover`) slides to the row under the pointer and snaps onto it (170 ms, `transform` only). It fades in at the first row and out when the pointer leaves, jumps along while the list scrolls, follows a row that moves, and jumps with reduced motion. The keyboard has its focus ring instead.

A chat that is moved by hand (`sidebar/useRowDrag.ts`) is a copy under the pointer, set by `transform` outside React; the others make room with `useListShift` as after a new message, and let go it glides into its place. With reduced motion it is there at once.

## A message on its way

Text is in the chat with the key press (8 to 21 ms in the built app), at 70 % opacity and with a clock. When WhatsApp has it, the opacity goes to 100 % in 260 ms and the clock becomes a tick. If it wasn't sent, it is not pale: a red mark and “Not sent. Try again” stand under it. Trying again keeps the message's id, so nobody can get it twice.
- **Status** (`components/status/`): the viewer pops in and out (`Pop`), the next post comes 28 px from the side it lies on, and the bar on top is a paused or running `scaleX` animation, so holding, pausing and writing an answer simply pause it.
- **Channels** (`components/channels/`): a channel comes over the chat and leaves the same way (`Pop`, 10 px); reaction chips fade in; a picture opens and closes with `Pop`. Older posts appear above without moving what is read.
- **Groups and profile** (`components/groups/`, `sidebar/Profile.tsx`): no motion of their own. Pages slide like every page over the list, windows are `Dialog`, chosen people come in with `content-in`.

### Start bar

`StartBar.tsx` moves only `scaleX`, linear, in the time the step took at the last start; without one it goes halfway into the step and waits. With reduced motion it jumps from step to step.
