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
3. **Centralized spring tokens:** Every spring config lives in `frontend/src/motion/springs.ts`. Do **not** hardcode inline `{ stiffness, damping, mass }` objects in feature components.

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

export const SPRING_SNAPPY = { type: 'spring', stiffness: 520, damping: 38, mass: 0.9 } as const;
export const SPRING_FLUID  = { type: 'spring', stiffness: 340, damping: 31, mass: 1 } as const;
export const SPRING_GENTLE = { type: 'spring', stiffness: 210, damping: 26, mass: 1.05 } as const;
export const SPRING_BOUNCE = { type: 'spring', stiffness: 420, damping: 19, mass: 0.85 } as const;
```

Use `scaleTransitionForSlowMo(transition, slowMo, factor)` when wiring slow-motion support; for damped harmonic oscillators it divides `stiffness` by `s²` and `damping` by `s` so the exact damping ratio and overshoot shape are preserved at `0.25x` speed.

---

## 3. `layoutId` Registry

Every `layoutId` in the codebase **must** be registered in this table. Update this doc in the same PR whenever a `layoutId` is added, renamed, or removed.

| `layoutId` | Component / Location | Visual Transition | Spring Token | Notes / Scoping |
|---|---|---|---|---|
| `chat-filter-pill` | `ChatSidebar.tsx` | Gliding active pill behind `All` / `Unread` / `Groups` / `Pinned` filter tabs | `SPRING_SNAPPY` | Single instance inside sidebar segmented track |
| `drawer-tab-pill` | `RightDrawer.tsx` | Gliding active pill across `Info` / `Media` / `Backup` right drawer tabs | `SPRING_SNAPPY` | Mounted only while right drawer is open |

> Removed `layoutId`s (intentional reliability upgrades):
> - `rail-active-account` (`AccountRail.tsx`) — replaced with squircle morph + hairline ring (no clashing side-stripe).
> - `chat-active-row` (`ChatSidebar.tsx`) — removed inside virtualized rows so highlights never fly from `y: 0` on scroll/filter; replaced with crisp tonal `bg-surface-active`.
> - `composer-dock` (`ComposerDock.tsx`) — removed redundant shared element; Reply/Edit strip smoothly animates height `0 → auto` inside `overflow-hidden`.
> - `photo-lightbox-${mediaId}` (`MessageBubble.tsx` ↔ `MediaLightbox.tsx`) — replaced `object-cover` ↔ `object-contain` warp with calm `scale: 0.96 → 1` + `opacity` lightbox transition.
> - Voice-note progress sweep (`MessageBubble.tsx` `VoiceNoteCard`) — driven at 60fps via `requestAnimationFrame` + `performance.now()` updating `--vn-progress` / `clip-path: inset(...)` directly on DOM refs (zero 10Hz Zustand snapping ticks).

---

## 4. Signature Interactions

- **Send-flight:** Pressing Enter/Send pops the outgoing bubble into the bottom of the timeline from a subtle offset toward the composer (`y: +14 → 0`, `scale: 0.96 → 1`, `opacity: 0 → 1`) using `SPRING_FLUID`, while the composer Send icon morphs smoothly back to the Mic button.
- **Reaction bar stagger:** Hovering/right-clicking a message reveals the quick emoji pill bar with a crisp per-item stagger (`~18–25ms` delay, `scale: 0.7 → 1`, `opacity: 0 → 1`) powered by `SPRING_SNAPPY`.
- **Command palette reveal (`Cmd/Ctrl+K`):** Backdrop fades in smoothly (`opacity: 0 → 1`) while the palette card drops from `y: -8`, `scale: 0.97` with `SPRING_FLUID` and exits cleanly without sluggish overhang.
- **Slide-out right drawer:** Translates horizontally via `transform: translateX(...)` with `SPRING_FLUID` and subtle hairline border separation — never animating panel width on every frame during heavy message lists.
- **Update Pill:** When a verified update is available, a restrained floating Jade/Amber pill enters from the top or bottom rail with `SPRING_GENTLE` and opens the changelog modal on click.

---

## 5. `0.25x` Motion Inspector (`/slowmo`)

To catch subtle frame drops, overshoot, misaligned `layoutId` anchors, or clipping during development, Lanner includes a **`0.25x` Motion Inspector**:

- **How to enable:**
  - Navigate to `/slowmo` (dev route / query flag) **or** toggle the Motion Inspector button inside the app's dev tools / command palette.
- **What it does:**
  - Scales transition durations / spring time scale down to **`0.25x`** speed so micro-interactions can be inspected visually frame by frame.
  - Displays optional overlay HUD showing current speed (`1x` / `0.5x` / `0.25x`), active spring preset, and reduced-motion simulation toggle.
- **Rules:**
  - Slow-motion mode must be strictly disabled or unobtrusive in default production user sessions unless explicitly invoked.
  - Use it alongside Playwright visual checks whenever tuning springs or adding a new `layoutId`.
