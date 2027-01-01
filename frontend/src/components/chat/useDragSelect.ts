import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { DRAG_FROM_PX } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

/** This close to the top or bottom edge the list scrolls along. */
const EDGE_PX = 56;
const FASTEST_PX = 16;

interface Drag {
  /** Where it began, measured from the message that was there: older ones that load above push both down. */
  from: number;
  x: number;
  y: number;
  /** What was chosen before. */
  before: string[];
  /** Begun on a chosen message, it takes away. */
  takes: boolean;
  going: boolean;
}

/**
 * Dragging over the empty space beside the messages chooses them, from the one it began at to the one
 * under the pointer. `between` gives the messages between two heights of the list, the nearest one at least.
 */
export function useDragSelect(
  scroll: RefObject<HTMLElement | null>,
  between: (a: number, b: number) => string[],
  insets: { top: number; bottom: number },
  /** Where a message begins now, in the list. */
  place: (id: string) => number | undefined,
): (e: PointerEvent<HTMLElement>) => void {
  const now = useRef({ between, insets, place });
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => {
    now.current = { between, insets, place };
  });
  useEffect(() => () => stop.current?.(), []);

  return (e) => {
    const list = scroll.current;
    const at = e.target as HTMLElement;
    if (!list || e.button !== 0 || e.pointerType === 'touch' || e.shiftKey || stop.current) return;
    const box = list.getBoundingClientRect();
    // The scroll bar is part of the list
    if (e.clientX >= box.left + list.clientWidth) return;
    if (!at.closest('[role="checkbox"]') && at.closest('.bubble, button, a, input, [role="slider"], [role="menu"]')) return;

    const height = (y: number) => y - list.getBoundingClientRect().top + list.scrollTop;
    const { selected } = useLannerStore.getState();
    const first = now.current.between(height(e.clientY), height(e.clientY))[0];
    if (!first) return;
    const drag: Drag = { from: height(e.clientY) - (now.current.place(first) ?? 0), x: e.clientX, y: e.clientY, before: selected ?? [], takes: selected?.includes(first) ?? false, going: false };
    const start = { x: e.clientX, y: e.clientY };
    let frame = 0;

    const choose = () => {
      const s = useLannerStore.getState();
      // Esc in the middle of it
      if (drag.going && s.selected === null) return end();
      const began = now.current.place(first);
      // The message it began at is gone: what is chosen stays as it is
      if (began === undefined) return end();
      drag.going = true;
      const over = now.current.between(drag.from + began, height(drag.y));
      const next = drag.takes ? drag.before.filter((id) => !over.includes(id)) : [...drag.before, ...over.filter((id) => !drag.before.includes(id))];
      if (s.selected?.length !== next.length || next.some((id, i) => id !== s.selected![i])) s.setSelected(next);
    };
    const along = () => {
      frame = 0;
      const edge = list.getBoundingClientRect();
      const { top, bottom } = now.current.insets;
      const up = edge.top + top + EDGE_PX - drag.y;
      const down = drag.y - (edge.bottom - bottom - EDGE_PX);
      const by = Math.max(-1, Math.min(1, (down > 0 ? down : up > 0 ? -up : 0) / EDGE_PX)) * FASTEST_PX;
      if (by === 0) return;
      const was = list.scrollTop;
      list.scrollTop += by;
      if (list.scrollTop === was) return;
      choose();
      if (stop.current) frame = requestAnimationFrame(along);
    };
    const move = (m: globalThis.PointerEvent) => {
      if (m.buttons === 0) return end();
      drag.x = m.clientX;
      drag.y = m.clientY;
      if (!drag.going && Math.hypot(drag.x - start.x, drag.y - start.y) < DRAG_FROM_PX) return;
      choose();
      if (stop.current && !frame) frame = requestAnimationFrame(along);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
      stop.current = null;
      if (!drag.going) return;
      // Let go on the tick it began at, that would be a click on it too
      const swallow = (c: MouseEvent) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    };
    stop.current = end;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
  };
}
