import { useLayoutEffect, useRef } from 'react';
import { playGlide, prefersReducedMotion } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

interface Place {
  left: number;
  right: number;
  top: number;
}

const FLIP_TARGETS = '[data-flip="box"], [role="log"] article, [role="log"] [role="separator"]';

/**
 * Opening the drawer or the list makes the chat column narrower in one step. This lets what
 * is in it travel from its old place to the new one while the drawer slides, so
 * both read as one movement (FLIP: measure before, measure after, play the
 * difference).
 *
 * Messages only move (`transform`). The header and the message box also change
 * width: two elements, for a quarter of a second, on something done rarely.
 */
export function usePaneShift(
  paneRef: React.RefObject<HTMLElement | null>,
  paneKey: string,
): void {
  const playRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const running = new Set<Animation>();
    let before: Map<Element, Place> | null = null;

    const targets = () =>
      Array.from(paneRef.current?.querySelectorAll(FLIP_TARGETS) ?? []);

    const measure = () => {
      const places = new Map<Element, Place>();
      for (const el of targets()) {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        if (bottom < 0 || top > window.innerHeight) continue;
        places.set(el, { left, right, top });
      }
      return places;
    };

    const play = () => {
      const first = before;
      before = null;
      if (!first) return;
      for (const animation of running) animation.cancel();
      running.clear();

      const last = measure();
      const { slowMo } = useLannerStore.getState();
      for (const [el, to] of last) {
        const from = first.get(el);
        if (!from) continue;
        const isBox = el instanceof HTMLElement && el.dataset.flip === 'box';
        const fromEnd = el.closest('.items-end') !== null;
        const dx = isBox
          ? (from.left + from.right - to.left - to.right) / 2
          : fromEnd
            ? from.right - to.right
            : from.left - to.left;
        const dy = isBox ? 0 : from.top - to.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;

        const start: Keyframe = { transform: `translate(${dx}px, ${dy}px)` };
        const end: Keyframe = { transform: 'translate(0, 0)' };
        if (isBox) {
          const oldWidth = `${from.right - from.left}px`;
          const newWidth = `${to.right - to.left}px`;
          Object.assign(start, { width: oldWidth, maxWidth: oldWidth });
          Object.assign(end, { width: newWidth, maxWidth: newWidth });
        }
        const animation = playGlide(el, [start, end], slowMo);
        running.add(animation);
        animation.onfinish = () => running.delete(animation);
      }
    };

    // Runs inside `set()`, before React has drawn anything: the old layout
    const unsubscribe = useLannerStore.subscribe((state, prev) => {
      if (
        (state.rightDrawer === null) === (prev.rightDrawer === null) &&
        state.listHidden === prev.listHidden
      ) {
        return;
      }
      if (prefersReducedMotion() || !('animate' in Element.prototype)) return;
      before = measure();
    });

    playRef.current = play;
    return () => {
      unsubscribe();
      playRef.current = null;
      for (const animation of running) animation.cancel();
    };
  }, [paneRef]);

  // After the list has measured its rows again, which happens in the same
  // commit; a microtask still runs before the paint
  useLayoutEffect(() => {
    queueMicrotask(() => playRef.current?.());
  }, [paneKey]);
}
