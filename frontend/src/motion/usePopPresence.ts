import { usePresence } from 'motion/react';
import { useLayoutEffect, useRef } from 'react';
import { playPop, prefersReducedMotion } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

/**
 * Small things that open and close all day: the right-click menu, Ctrl+K, the
 * message toolbar. They fade in from `away` and take the same way back.
 * Use it inside `<AnimatePresence>`.
 *
 * Nothing waits for it: the element takes clicks and keys from its first frame,
 * and lets them through from the moment it starts to leave.
 */
export function usePopPresence<T extends HTMLElement>(away = 'none') {
  const ref = useRef<T>(null);
  const [isPresent, safeToRemove] = usePresence();
  const running = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.style.pointerEvents = isPresent ? '' : 'none';
    if (!el || typeof el.animate !== 'function') {
      // Later: AnimatePresence notes who is leaving in its own effect, after this one
      if (!isPresent) queueMicrotask(safeToRemove);
      return;
    }

    const hidden: Keyframe = {
      opacity: 0,
      transform: prefersReducedMotion() ? 'none' : away,
    };
    const shown: Keyframe = { opacity: 1, transform: 'none' };
    let from = isPresent ? hidden : shown;
    if (running.current) {
      // Turned round halfway: go on from here
      const { opacity, transform } = getComputedStyle(el);
      from = { opacity, transform };
      running.current.cancel();
    }

    const animation = playPop(
      el,
      [from, isPresent ? shown : hidden],
      isPresent,
      useLannerStore.getState().slowMo,
    );
    running.current = animation;
    animation.onfinish = () => {
      running.current = null;
      if (!isPresent) safeToRemove();
    };
  }, [away, isPresent, safeToRemove]);

  return { ref, isPresent };
}
