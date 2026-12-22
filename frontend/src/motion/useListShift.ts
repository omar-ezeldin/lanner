import { useLayoutEffect, useRef } from 'react';
import { playGlide, prefersReducedMotion } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

const NOBODY: ReadonlySet<string> = new Set();

/**
 * Lets rows travel when one chat changes place, arrives or leaves: pin and
 * unpin, archive and unarchive, a new message. Rows are found by `data-row-id`.
 * A bigger change (another filter, a search, another account) stays instant.
 *
 * A community that opens or folds is a curtain: its groups stand still, and the
 * rows under them slide down to show them, or up to cover them.
 */
export function useListShift(
  boxRef: React.RefObject<HTMLElement | null>,
  ids: string[],
  rowHeight: number,
  inside: ReadonlySet<string> = NOBODY,
): void {
  const last = useRef<{ ids: string[]; rows: Map<string, HTMLElement>; inside: ReadonlySet<string> }>({
    ids: [],
    rows: new Map(),
    inside,
  });

  const runningRef = useRef(new WeakMap<HTMLElement, Animation>());

  useLayoutEffect(() => {
    const before = last.current;
    const rows = new Map<string, HTMLElement>();
    for (const el of boxRef.current?.querySelectorAll<HTMLElement>('[data-row-id]') ?? []) {
      rows.set(el.dataset.rowId ?? '', el);
    }
    last.current = { ids, rows, inside };

    const gone = before.ids.filter((id) => !ids.includes(id));
    const came = ids.filter((id) => !before.ids.includes(id));
    const curtain =
      gone.length + came.length > 1 &&
      gone.every((id) => before.inside.has(id)) &&
      came.every((id) => inside.has(id));
    const box = boxRef.current;
    if (
      !box ||
      before.ids.length === 0 ||
      (gone.length + came.length > 1 && !curtain) ||
      typeof box.animate !== 'function' ||
      prefersReducedMotion() ||
      ids.join() === before.ids.join()
    ) {
      return;
    }
    const { slowMo } = useLannerStore.getState();

    for (const id of gone) {
      const ghost = before.rows.get(id)?.cloneNode(true) as HTMLElement | undefined;
      const row = box.firstElementChild;
      if (!ghost || !row) continue;
      ghost.removeAttribute('data-row-id');
      ghost.inert = true;
      row.append(ghost);
      playGlide(ghost, [{ opacity: 1 }, { opacity: 0 }], slowMo).onfinish = () =>
        ghost.remove();
    }

    const running = runningRef.current;
    let longest = 0;
    let mover: HTMLElement | null = null;
    for (const [id, el] of rows) {
      const from = before.ids.indexOf(id);
      const to = ids.indexOf(id);
      if (from === -1) {
        playGlide(el, [{ opacity: 0 }, { opacity: 1 }], slowMo);
        continue;
      }
      const old = running.get(el);
      if (from === to) continue;
      // Turned round halfway: go on from where the row is now
      const start = old
        ? new DOMMatrix(getComputedStyle(el).transform).m42
        : from * rowHeight;
      if (old) {
        old.onfinish = null;
        old.cancel();
      }
      const animation = playGlide(
        el,
        [
          { transform: `translateY(${start}px)` },
          { transform: `translateY(${to * rowHeight}px)` },
        ],
        slowMo,
      );
      if (Math.abs(from - to) > longest) {
        longest = Math.abs(from - to);
        mover = el;
      }
      running.set(el, animation);
      if (curtain) {
        el.style.zIndex = '1';
        el.style.backgroundColor = 'var(--c-panel)';
      }
      animation.onfinish = () => {
        running.delete(el);
        el.style.zIndex = '';
        el.style.backgroundColor = '';
      };
    }
    // The one that jumped passes over the others, not through them
    if (mover && longest > 1 && !curtain) {
      mover.style.zIndex = '1';
      mover.style.backgroundColor = 'var(--c-panel)';
    }
  }, [boxRef, ids, inside, rowHeight]);
}
