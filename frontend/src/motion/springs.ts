import type { Transition } from 'motion/react';

/**
 * Slow-motion factor used by the Motion Inspector (`/slowmo`).
 * A factor of 4 plays animations at 0.25x speed.
 */
export const SLOW_MO_FACTOR = 4;

/**
 * How close a spring must get before it stops. The library's own limit is half a
 * pixel for longer moves, which shows as a small jump at the very end.
 */
const REST = { restDelta: 0.001, restSpeed: 0.01 } as const;

/**
 * Crisp micro-interactions: buttons, pills, toggles, and active indicators.
 */
export const SPRING_SNAPPY = {
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.9,
  ...REST,
} as const satisfies Transition;

/**
 * Smooth spatial transitions: panes, drawers, layout morphs, and list reorders.
 */
export const SPRING_FLUID = {
  type: 'spring',
  stiffness: 340,
  damping: 31,
  mass: 1,
  ...REST,
} as const satisfies Transition;

/**
 * Calm ambient settles: overlays, message arrivals, and theme transitions.
 */
export const SPRING_GENTLE = {
  type: 'spring',
  stiffness: 210,
  damping: 26,
  mass: 1.05,
  ...REST,
} as const satisfies Transition;

/**
 * Playful tactile rebound: reactions, unread badges, and confirmation pops.
 */
export const SPRING_BOUNCE = {
  type: 'spring',
  stiffness: 420,
  damping: 19,
  mass: 0.85,
  ...REST,
} as const satisfies Transition;

/**
 * Several things that must travel as one: the reply strip, the message list
 * above it, and the panes beside the drawer. A fixed time and curve instead of
 * a spring, because parts of it are played by the browser (`element.animate`)
 * and they have to land on the same frame.
 */
export const GLIDE = {
  type: 'tween',
  duration: 0.26,
  ease: [0.22, 1, 0.36, 1],
} as const satisfies Transition;

/**
 * Leaving is shorter than arriving, and has a fixed end. A spring kept things on
 * screen, invisible but in the way, until its last fraction of a pixel.
 */
export const EXIT = {
  type: 'tween',
  duration: 0.14,
  ease: [0.22, 1, 0.36, 1],
} as const satisfies Transition;

/** Plays `GLIDE` with the browser's own animation call; honours the 0.25x Motion Inspector. */
export function playGlide(
  element: Element,
  keyframes: Keyframe[],
  slowMo: boolean,
): Animation {
  return element.animate(keyframes, {
    duration: GLIDE.duration * 1000 * (slowMo ? SLOW_MO_FACTOR : 1),
    easing: `cubic-bezier(${GLIDE.ease.join(', ')})`,
  });
}

/** The theme's circle, over the picture of the whole window. */
export function playReveal(
  root: Element,
  clipPaths: [string, string],
  back: boolean,
  slowMo: boolean,
): Animation {
  return root.animate(
    { clipPath: clipPaths },
    {
      duration: (back ? 320 : 380) * (slowMo ? SLOW_MO_FACTOR : 1),
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'both',
      pseudoElement: back
        ? '::view-transition-old(root)'
        : '::view-transition-new(root)',
    },
  );
}

/** Menus and Ctrl+K: used all day, so barely longer than a blink. */
export const POP = { in: 0.16, out: 0.12, ease: GLIDE.ease } as const;

/** Plays `POP`. It holds its last frame, so nothing flashes before it is removed. */
export function playPop(
  element: Element,
  keyframes: Keyframe[],
  entering: boolean,
  slowMo: boolean,
): Animation {
  return element.animate(keyframes, {
    duration: (entering ? POP.in : POP.out) * 1000 * (slowMo ? SLOW_MO_FACTOR : 1),
    easing: `cubic-bezier(${POP.ease.join(', ')})`,
    fill: entering ? 'none' : 'forwards',
  });
}

/** For `element.animate()`, which ignores `<MotionConfig reducedMotion>`. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
  );
}

/**
 * Scales a Motion transition cleanly for slow-motion inspection (`0.25x` speed
 * when `slowMo` is true).
 *
 * For a damped harmonic oscillator with time scaled by `s = SLOW_MO_FACTOR`:
 * - `stiffness' = stiffness / s²`
 * - `damping' = damping / s`
 * This preserves the exact damping ratio and overshoot shape at 1/s speed.
 *
 * For tween/duration-based transitions, `duration`, `delay`, and `repeatDelay`
 * are multiplied by `s`.
 */
export function scaleTransitionForSlowMo<T extends Transition>(
  transition: T,
  slowMo: boolean,
  factor: number = SLOW_MO_FACTOR,
): T {
  if (!slowMo || factor <= 1) {
    return transition;
  }

  const scaled = { ...transition } as Record<string, unknown>;

  if (typeof scaled.delay === 'number') {
    scaled.delay = scaled.delay * factor;
  }
  if (typeof scaled.repeatDelay === 'number') {
    scaled.repeatDelay = scaled.repeatDelay * factor;
  }

  if (scaled.type === 'spring') {
    const hasPhysics =
      typeof scaled.stiffness === 'number' || typeof scaled.damping === 'number';

    if (hasPhysics) {
      if (typeof scaled.stiffness === 'number') {
        scaled.stiffness = scaled.stiffness / (factor * factor);
      }
      if (typeof scaled.damping === 'number') {
        scaled.damping = scaled.damping / factor;
      }
    }

    if (typeof scaled.duration === 'number') {
      scaled.duration = scaled.duration * factor;
    }
    if (typeof scaled.visualDuration === 'number') {
      scaled.visualDuration = scaled.visualDuration * factor;
    }
  } else if (typeof scaled.duration === 'number') {
    scaled.duration = scaled.duration * factor;
  }

  return scaled as T;
}

/** From here on a press on a line is a drag and follows the finger; a click glides. */
export const DRAG_FROM_PX = 4;
