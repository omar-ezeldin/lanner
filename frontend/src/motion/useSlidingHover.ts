import { useCallback, useEffect, useRef, type PointerEvent } from 'react';

/**
 * One highlight for a whole list: it slides to the row under the pointer and snaps onto it.
 * It lies in the list's content and only its transform and opacity change; no row draws again.
 * A space between two rows belongs to the one above, so it doesn't blink on the way.
 */
export function useSlidingHover(count: number, rowStep: number, order: unknown) {
  const mark = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ y: number } | null>(null);
  const shown = useRef(false);

  const place = useCallback(
    (slide: boolean) => {
      const el = mark.current;
      const box = el?.parentElement?.getBoundingClientRect();
      if (!el || !box) return;
      const at = pointer.current ? Math.floor((pointer.current.y - box.top) / rowStep) : -1;
      const on = at >= 0 && at < count;
      if (on) {
        // The first row lights up where it is, and a list that scrolls takes the light along
        if (!slide || !shown.current) {
          el.style.transition = 'none';
          el.style.transform = `translateY(${at * rowStep}px)`;
          void el.offsetHeight;
          el.style.transition = '';
        } else el.style.transform = `translateY(${at * rowStep}px)`;
      }
      if (on !== shown.current) el.style.opacity = on ? '1' : '0';
      shown.current = on;
    },
    [count, rowStep],
  );

  // Rows changed places under a pointer that stands still
  useEffect(() => place(true), [order, place]);

  return {
    mark,
    handlers: {
      onPointerMove: (e: PointerEvent) => {
        if (e.pointerType === 'touch') return;
        pointer.current = { y: e.clientY };
        place(true);
      },
      onPointerLeave: () => {
        pointer.current = null;
        place(true);
      },
      onScroll: () => place(false),
    },
  };
}
