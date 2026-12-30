import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { neighbours, type ListRow } from '@/lib/communities';
import { moveTo, type Move } from '@/lib/moved';
import { playGlide, prefersReducedMotion } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

/** Further than a hand trembles in a click. */
const START_PX = 8;
/** So near to an edge the list scrolls along. */
const EDGE_PX = 56;
const SCROLL_PX = 14;

export interface Held {
  id: string;
  /** What it would be sorted by if it were let go now; undefined while it is where it was. */
  move?: Move | null;
}

/** Its place among the rows it can change with, and the top each of these places has. */
function placesFor(rows: ListRow[], id: string) {
  const rest = rows.filter((r) => r.id !== id);
  const others = neighbours(rows, id).filter((r) => r.id !== id);
  const tops = others.map((o) => rest.indexOf(o));
  const last = others[others.length - 1];
  if (last) {
    let end = rest.indexOf(last) + 1;
    // Under the open groups of a community, not between them
    if (last.kind === 'community') while (rest[end]?.kind === 'chat' && (rest[end] as { inside: boolean }).inside) end += 1;
    tops.push(end);
  }
  return tops;
}

/**
 * Rows moved with the mouse. A copy of the row follows the pointer without React
 * drawing anything; the list under it is drawn again only when the place changes,
 * and `useListShift` lets the others make room. Esc puts it back.
 */
export function useRowDrag(
  boxRef: RefObject<HTMLElement | null>,
  /** The rows as they are without this drag, and as they are shown now. */
  normal: ListRow[],
  held: Held | null,
  setHeld: (held: Held | null) => void,
  shown: ListRow[],
  step: number,
) {
  const copyRef = useRef<HTMLDivElement>(null);
  /** Where the copy is. React never sets it, or it would jump whenever the list is drawn. */
  const copyY = useRef(0);
  const [landing, setLanding] = useState<string | null>(null);
  const now = useRef({ normal, held });
  useLayoutEffect(() => {
    now.current = { normal, held };
  });
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const carried = held?.id ?? landing;
  useLayoutEffect(() => {
    if (carried && copyRef.current) copyRef.current.style.transform = `translateY(${copyY.current}px)`;
  }, [carried]);

  // The copy goes to the place that was made for it, then the row itself is there again
  const top = landing ? shown.findIndex((r) => r.id === landing) * step : -1;
  useLayoutEffect(() => {
    const copy = copyRef.current;
    if (landing === null) return;
    if (!copy || top < 0 || prefersReducedMotion() || typeof copy.animate !== 'function') {
      setLanding(null);
      return;
    }
    const from = `translateY(${copyY.current}px)`;
    copy.style.transform = `translateY(${top}px)`;
    const { slowMo } = useLannerStore.getState();
    const glide = playGlide(copy, [{ transform: from }, { transform: `translateY(${top}px)` }], slowMo);
    const lift = copy.firstElementChild;
    if (lift) playGlide(lift, [{ opacity: 1 }, { opacity: 0 }], slowMo);
    glide.onfinish = () => setLanding(null);
    return () => {
      glide.onfinish = null;
      glide.cancel();
    };
    // A message that arrives meanwhile only changes where it lands
  }, [landing, top]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      const box = boxRef.current;
      const target = e.target as HTMLElement;
      const row = target.closest<HTMLElement>('[data-row-id]');
      const id = row?.dataset.rowId;
      if (!box || !row || !id || e.button !== 0 || e.pointerType === 'touch' || target.closest('.row-more') || stop.current) return;
      const { pointerId, clientX: x0, clientY: y0 } = e;
      const grip = y0 - row.getBoundingClientRect().top;
      let pointer = y0;
      let dragging = false;
      let frame = 0;
      let first = -1;
      let at = -1;

      const place = () => {
        const { normal: rows } = now.current;
        const tops = placesFor(rows, id);
        const content = box.firstElementChild;
        if (!content || tops.length === 0 || !rows.some((r) => r.id === id)) return end(false);
        const y = Math.max(0, Math.min((rows.length - 1) * step, pointer - content.getBoundingClientRect().top - grip));
        copyY.current = y;
        if (copyRef.current) copyRef.current.style.transform = `translateY(${y}px)`;
        let to = 0;
        tops.forEach((t, i) => {
          if (Math.abs(t * step - y) < Math.abs(tops[to]! * step - y)) to = i;
        });
        first = neighbours(rows, id).findIndex((r) => r.id === id);
        if (to === at) return;
        at = to;
        setHeld({ id, move: to === first ? undefined : moveTo(id, to, neighbours(rows, id)) });
      };
      const loop = () => {
        const { top: t, bottom } = box.getBoundingClientRect();
        const near = pointer < t + EDGE_PX ? pointer - t - EDGE_PX : pointer > bottom - EDGE_PX ? pointer - bottom + EDGE_PX : 0;
        if (near) box.scrollTop += Math.max(-1, Math.min(1, near / EDGE_PX)) * SCROLL_PX;
        frame = requestAnimationFrame(loop);
        place();
      };
      const begin = () => {
        dragging = true;
        box.setPointerCapture?.(pointerId);
        const it = now.current.normal.find((r) => r.id === id);
        // As one row it can be carried
        if (it?.kind === 'community' && it.open) useLannerStore.getState().setCommunityOpen(it.community.id, false);
        setLanding(null);
        setHeld({ id });
        place();
        frame = requestAnimationFrame(loop);
      };
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        pointer = ev.clientY;
        if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) > START_PX) begin();
      };
      const end = (keep: boolean) => {
        stop.current = null;
        cancelAnimationFrame(frame);
        for (const [name, f, capture] of listeners) window.removeEventListener(name, f as EventListener, capture);
        if (!dragging) return;
        const result = now.current.held;
        if (keep && result?.id === id && result.move !== undefined) useLannerStore.getState().moveRow(id, result.move);
        setHeld(null);
        setLanding(id);
        // The click that follows is the end of this, not an open chat
        const swallow = (ev: Event) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      };
      const up = (ev: PointerEvent) => ev.pointerId === pointerId && end(true);
      const cancel = () => end(false);
      const key = (ev: KeyboardEvent) => {
        if (!dragging || ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        end(false);
      };
      const listeners = [
        ['pointermove', move, false],
        ['pointerup', up, false],
        ['pointercancel', cancel, false],
        ['blur', cancel, false],
        ['keydown', key, true],
      ] as const;
      for (const [name, f, capture] of listeners) window.addEventListener(name, f as EventListener, capture);
      stop.current = cancel;
    },
    [boxRef, setHeld, step],
  );

  return useMemo(() => ({ copyRef, carried, dragging: held !== null, onPointerDown }), [carried, held, onPointerDown]);
}
