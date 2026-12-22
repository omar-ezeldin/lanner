import { useEffect, useRef, useState, type RefObject } from 'react';
import { cn } from '@/lib/cn';
import { fitListWidth, LIST_WIDTH, listWidthCss, saveListWidth } from '@/lib/listWidth';
import { prefersReducedMotion } from '@/motion/springs';

const STEP = 16;
const BACK_MS = 200;

/**
 * The edge between the list and the chat: drag it, use the arrow keys, or press
 * twice for the usual width. While it moves only one CSS value changes, once per
 * frame; React hears about it at the end.
 */
export function ListEdge({ rootRef, width, onWidth }: { rootRef: RefObject<HTMLElement | null>; width: number; onWidth: (px: number) => void }) {
  const [held, setHeld] = useState(false);
  const now = useRef(width);
  const frame = useRef(0);
  const from = useRef<{ x: number; width: number } | null>(null);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const show = (px: number) => {
    now.current = px;
    rootRef.current?.style.setProperty('--list', listWidthCss(px));
  };
  const keep = (px: number) => {
    cancelAnimationFrame(frame.current);
    show(px);
    onWidth(px);
    saveListWidth(px);
  };
  const back = () => {
    cancelAnimationFrame(frame.current);
    const start = now.current;
    const began = performance.now();
    const step = (time: number) => {
      const t = prefersReducedMotion() ? 1 : Math.min(1, Math.max(0, time - began) / BACK_MS);
      if (t === 1) return keep(LIST_WIDTH.usual);
      show(start + (LIST_WIDTH.usual - start) * (1 - (1 - t) ** 3));
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  };
  const drop = () => {
    if (!from.current) return;
    from.current = null;
    setHeld(false);
    keep(fitListWidth(now.current));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the chat list"
      aria-valuenow={width}
      aria-valuemin={LIST_WIDTH.least}
      aria-valuemax={LIST_WIDTH.most}
      title="Drag to change the width. Double-click for the usual one."
      tabIndex={0}
      className="list-edge group/edge absolute inset-y-0 z-30 flex w-[9px] cursor-col-resize touch-none justify-center outline-none max-[760px]:hidden"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        cancelAnimationFrame(frame.current);
        e.currentTarget.setPointerCapture(e.pointerId);
        // From what is seen: a small window can show less than was wished for
        const seen = parseFloat(getComputedStyle(e.currentTarget).left) + 5 - 60;
        from.current = { x: e.clientX, width: seen };
        now.current = seen;
        setHeld(true);
      }}
      onPointerMove={(e) => {
        const start = from.current;
        if (!start) return;
        const px = fitListWidth(start.width + e.clientX - start.x);
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => show(px));
        now.current = px;
      }}
      onPointerUp={drop}
      onLostPointerCapture={drop}
      onDoubleClick={back}
      onKeyDown={(e) => {
        const to = { ArrowLeft: now.current - STEP, ArrowRight: now.current + STEP, Home: LIST_WIDTH.least, End: LIST_WIDTH.most }[e.key];
        if (to === undefined && e.key !== 'Enter') return;
        e.preventDefault();
        e.stopPropagation();
        if (to === undefined) back();
        else keep(fitListWidth(to));
      }}
    >
      <span
        aria-hidden="true"
        className={cn(
          'fade h-full w-[3px] bg-green-text opacity-0 group-hover/edge:opacity-60 group-focus-visible/edge:opacity-100',
          held && 'opacity-100!',
        )}
      />
    </div>
  );
}
