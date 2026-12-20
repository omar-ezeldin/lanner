import type { Transition } from 'motion/react';

/**
 * Slow-motion factor used by the Motion Inspector (`/slowmo`).
 * A factor of 4 plays animations at 0.25x speed.
 */
export const SLOW_MO_FACTOR = 4;

/**
 * Crisp micro-interactions: buttons, pills, toggles, and active indicators.
 */
export const SPRING_SNAPPY = {
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.9,
} as const satisfies Transition;

/**
 * Smooth spatial transitions: panes, drawers, layout morphs, and list reorders.
 */
export const SPRING_FLUID = {
  type: 'spring',
  stiffness: 340,
  damping: 31,
  mass: 1,
} as const satisfies Transition;

/**
 * Calm ambient settles: overlays, message arrivals, and theme transitions.
 */
export const SPRING_GENTLE = {
  type: 'spring',
  stiffness: 210,
  damping: 26,
  mass: 1.05,
} as const satisfies Transition;

/**
 * Playful tactile rebound: reactions, unread badges, and confirmation pops.
 */
export const SPRING_BOUNCE = {
  type: 'spring',
  stiffness: 420,
  damping: 19,
  mass: 0.85,
} as const satisfies Transition;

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
