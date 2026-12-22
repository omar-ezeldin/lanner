import { usePresence } from 'motion/react';
import { useLayoutEffect, useRef } from 'react';
import { playGlide, prefersReducedMotion } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

/**
 * Slides an element in from behind its edge, and back out before it is removed.
 * Use it inside `<AnimatePresence>`.
 *
 * It starts in the layout phase with the browser's own animation call, exactly
 * like the message list's glide, so both begin on the same frame. Turning round
 * halfway goes on from wherever the element is.
 */
export function useSlidePresence<T extends HTMLElement>(
  axis: 'x' | 'y',
  /** -1: from the left or the top edge instead of the right or the bottom one. */
  side: 1 | -1 = 1,
  /** It comes in with what it lies in, so it is in its place from the start. */
  inPlace = false,
) {
  const ref = useRef<T>(null);
  const [isPresent, safeToRemove] = usePresence();
  const running = useRef<Animation | null>(null);
  const placed = useRef(inPlace);

  useLayoutEffect(() => {
    const el = ref.current;
    const still = !el || typeof el.animate !== 'function' || prefersReducedMotion();
    if (still) {
      // Not inside this effect: AnimatePresence only notes who is leaving in its
      // own, which runs after this one
      if (!isPresent) {
        if (el) el.style.visibility = 'hidden';
        queueMicrotask(safeToRemove);
      }
      return;
    }

    if (placed.current && isPresent) return;
    placed.current = false;

    const at = (px: number) =>
      `translate${axis.toUpperCase()}(${Math.round(px * 100) / 100}px)`;
    const away = side * (axis === 'x' ? el.offsetWidth : el.offsetHeight);
    let from = isPresent ? away : 0;
    if (running.current) {
      const now = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      from = axis === 'x' ? now.m41 : now.m42;
      running.current.cancel();
    }

    const animation = playGlide(
      el,
      [{ transform: at(from) }, { transform: at(isPresent ? 0 : away) }],
      useLannerStore.getState().slowMo,
    );
    running.current = animation;
    animation.onfinish = () => {
      running.current = null;
      if (!isPresent) {
        // Stay outside until React has taken it away
        el.style.visibility = 'hidden';
        safeToRemove();
      }
    };
  }, [axis, isPresent, safeToRemove, side]);

  return { ref, isPresent };
}
