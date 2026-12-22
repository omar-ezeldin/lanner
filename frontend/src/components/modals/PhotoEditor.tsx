import { Pencil, Redo2, Type, Undo2, X } from 'lucide-react';
import { AnimatePresence, motion, usePresence } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Caret } from '@/components/ui/Caret';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { edgeOf, FONTS, linePath, textDirection, marksOf, NO_DRAWING, type Drawing, type Mark } from '@/lib/marks';
import { EXIT, playGlide, prefersReducedMotion, scaleTransitionForSlowMo } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

const COLOURS: Array<[string, string]> = [
  ['#ff3b30', 'Red'],
  ['#ff9f0a', 'Orange'],
  ['#ffe03a', 'Yellow'],
  ['#25cf72', 'Green'],
  ['#2f9bff', 'Blue'],
  ['#ffffff', 'White'],
  ['#111111', 'Black'],
];
/** Parts of the photo's longer side, so they look the same on every photo. */
const SIZES: Array<[number, string, number]> = [
  [0.005, 'Thin', 5],
  [0.011, 'Medium', 9],
  [0.024, 'Thick', 15],
];
const TEXT_SIZES = [0.035, 0.055, 0.09];

interface PhotoEditorProps {
  url: string;
  width: number;
  height: number;
  /** What was drawn on it before, with the way back through it. */
  drawing?: Drawing;
  /** The small picture it opens out of, and goes back into. */
  from: () => Element | null;
  onDone: (drawing: Drawing) => void;
  doneLabel?: string;
  /** A window lies over it and has the keys. */
  covered?: boolean;
  onClose: (unsaved: Drawing | null) => void;
}

interface Writing {
  id: number;
  x: number;
  y: number;
  text: string;
  old?: Mark;
}

const stepOn = ({ list, at }: Drawing, next: Mark[]): Drawing => ({
  list: [...list.slice(0, at + 1), next],
  at: at + 1,
});

/** Draw and write on a photo before it is sent. Use it inside `<AnimatePresence>`. */
export function PhotoEditor({ url, width, height, drawing: before = NO_DRAWING, from, onDone, doneLabel = 'Done', covered, onClose }: PhotoEditorProps) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const [isPresent, safeToRemove] = usePresence();
  const backRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<SVGPathElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const running = useRef<Animation[]>([]);

  const [tool, setTool] = useState<'pen' | 'text'>('pen');
  const [color, setColor] = useState(COLOURS[0]![0]);
  const [size, setSize] = useState(1);
  const [steps, setSteps] = useState(before);
  const [writing, setWriting] = useState<Writing | null>(null);
  const [fit, setFit] = useState({ width: 0, height: 0 });
  const marks = marksOf(steps);
  const nextId = useRef(Math.max(0, ...before.list.flat().map((m) => m.id)) + 1);
  /** Drawn by hand just now: it is there already and must not fade in. */
  const fresh = useRef(0);
  const long = Math.max(width, height);
  const scale = fit.width / width || 0;

  const put = useCallback((next: Mark[]) => {
    setSteps((s) => stepOn(s, next));
  }, []);
  const walk = (by: -1 | 1) => {
    fresh.current = 0;
    setSteps((s) => ({ ...s, at: Math.max(0, Math.min(s.list.length - 1, s.at + by)) }));
  };

  // The photo as large as the room allows, never larger than twice its size
  useLayoutEffect(() => {
    const room = roomRef.current;
    if (!room) return;
    const measure = () => {
      const by = Math.min(room.clientWidth / width, room.clientHeight / height, 2);
      setFit({ width: Math.round(width * by), height: Math.round(height * by) });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(room);
    return () => watch.disconnect();
  }, [height, width]);

  // Out of its small picture, and back into it
  useLayoutEffect(() => {
    const back = backRef.current;
    const stage = stageRef.current;
    if (!back || !stage || typeof stage.animate !== 'function') {
      if (!isPresent) queueMicrotask(safeToRemove);
      return;
    }
    if (fit.width === 0) return;
    const midway = running.current.some((a) => a.playState === 'running');
    const now = { transform: getComputedStyle(stage).transform, opacity: getComputedStyle(back).opacity };
    for (const a of running.current) a.cancel();
    const small = prefersReducedMotion() ? null : from()?.getBoundingClientRect();
    const box = stage.getBoundingClientRect();
    const away = small?.width
      ? `translate(${small.left + small.width / 2 - box.left - box.width / 2}px, ${
          small.top + small.height / 2 - box.top - box.height / 2
        }px) scale(${Math.max(small.width / box.width, small.height / box.height)})`
      : 'scale(0.94)';
    const slow = useLannerStore.getState().slowMo;
    running.current = [
      playGlide(
        stage,
        [{ transform: midway ? now.transform : isPresent ? away : 'none' }, { transform: isPresent ? 'none' : away }],
        slow,
      ),
      playGlide(back, [{ opacity: midway ? now.opacity : isPresent ? 0 : 1 }, { opacity: isPresent ? 1 : 0 }], slow),
    ];
    running.current[1]!.onfinish = () => {
      if (isPresent) return;
      back.style.visibility = 'hidden';
      safeToRemove();
    };
    // Only on the way in and out, not when the window changes its size
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPresent, fit.width > 0]);

  // Nothing behind it can be reached while it is open
  useEffect(() => {
    if (!isPresent) return;
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    backRef.current?.focus({ preventScroll: true });
    return () => {
      root?.removeAttribute('inert');
      // Back to the photo it was opened from, if that is still open
      const viewer = document.querySelector<HTMLElement>('[data-viewer]');
      if (viewer) viewer.focus({ preventScroll: true });
      else focusMessageBox();
    };
  }, [isPresent]);

  /** Ends the writing; gives back the drawing as it is then. */
  const endWriting = (): Drawing => {
    if (!writing) return steps;
    const text = writing.text.trim();
    setWriting(null);
    const others = marks.filter((m) => m.id !== writing.id);
    if (!text) {
      if (!writing.old) return steps;
      put(others);
      return stepOn(steps, others);
    }
    const mark: Mark = {
      id: writing.id,
      kind: 'text',
      color,
      size: Math.round(TEXT_SIZES[size]! * long),
      x: writing.x,
      y: writing.y,
      text,
    };
    fresh.current = mark.id;
    const next = [...others, mark];
    if (JSON.stringify(writing.old) === JSON.stringify(mark)) return steps;
    put(next);
    return stepOn(steps, next);
  };

  const leave = () => {
    const last = endWriting();
    onClose(JSON.stringify(marksOf(last)) === JSON.stringify(marksOf(before)) ? null : last);
  };

  // All keys end here: behind it a letter would land in the message box
  useEffect(() => {
    if (!isPresent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (covered) return;
      e.stopPropagation();
      if (e.isComposing) return;
      const command = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (writing) endWriting();
        else leave();
      } else if (writing && e.key === 'Enter') {
        e.preventDefault();
        endWriting();
      } else if (!writing && command && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault();
        walk(e.code === 'KeyY' || e.shiftKey ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  useEffect(() => {
    if (writing) inputRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writing?.id]);

  const pointOf = (e: { clientX: number; clientY: number }): [number, number] => {
    const box = stageRef.current!.getBoundingClientRect();
    const round = (n: number) => Math.round(n * 10) / 10;
    return [
      round(((e.clientX - box.left) / box.width) * width),
      round(((e.clientY - box.top) / box.height) * height),
    ];
  };

  const draw = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    svg.setPointerCapture(e.pointerId);
    const points = pointOf(e) as number[];
    const line = liveRef.current!;
    const lineWidth = SIZES[size]![0] * long;
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', String(lineWidth));
    line.setAttribute('d', linePath(points));
    // Straight into the picture: nothing is rendered while the pen moves
    const move = (ev: PointerEvent) => {
      const all = ev.getCoalescedEvents?.() ?? [];
      for (const p of all.length > 0 ? all : [ev]) points.push(...pointOf(p));
      line.setAttribute('d', linePath(points));
    };
    const end = () => {
      svg.removeEventListener('pointermove', move);
      svg.removeEventListener('pointerup', end);
      svg.removeEventListener('pointercancel', end);
      const id = nextId.current++;
      fresh.current = id;
      put([...marks, { id, kind: 'line', color, width: lineWidth, points }]);
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
  };
  // The finished line is there now: the one under the pen can go
  useLayoutEffect(() => liveRef.current?.setAttribute('d', ''), [steps]);

  /** Moves a text, or opens it when it was only pressed. */
  const holdText = (e: React.PointerEvent<SVGElement>, mark: Extract<Mark, { kind: 'text' }>) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const [x0, y0] = pointOf(e);
    let dx = 0;
    let dy = 0;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const [x, y] = pointOf(ev);
      dx = x - x0;
      dy = y - y0;
      moved ||= Math.hypot(dx, dy) * scale > 4;
      if (moved) el.setAttribute('transform', `translate(${dx} ${dy})`);
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      el.removeAttribute('transform');
      if (moved) {
        fresh.current = mark.id;
        put(marks.map((m) => (m.id === mark.id ? { ...mark, x: mark.x + dx, y: mark.y + dy } : m)));
        return;
      }
      setTool('text');
      setColor(mark.color);
      const near = TEXT_SIZES.map((t) => Math.abs(t * long - mark.size));
      setSize(near.indexOf(Math.min(...near)));
      setWriting({ id: mark.id, x: mark.x, y: mark.y, text: mark.text, old: mark });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };

  const press = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !isPresent) return;
    // The input keeps the focus until it is decided what this press means
    e.preventDefault();
    if (writing) {
      endWriting();
      return;
    }
    if (tool === 'pen') draw(e);
    else {
      const [x, y] = pointOf(e);
      setWriting({ id: nextId.current++, x, y, text: '' });
    }
  };

  const fontSize = TEXT_SIZES[size]! * long * scale;
  const button =
    'press flex h-10 w-10 items-center justify-center rounded-full text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-35';

  return createPortal(
    <div
      ref={backRef}
      role="dialog"
      aria-modal="true"
      aria-label="Draw or write on the photo"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#080b0a] text-white outline-none select-none"
      style={{ pointerEvents: isPresent ? undefined : 'none', '--c-green-text': '#ffffff' } as React.CSSProperties}
    >
      <header className="grid h-[60px] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-3">
        <button type="button" aria-label="Close without the changes" title="Close (Esc)" onClick={leave} className={button}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <div className="flex items-center gap-1">
          <div role="radiogroup" aria-label="Tool" className="relative grid grid-cols-2 rounded-full bg-white/10 p-0.5">
            <span
              aria-hidden="true"
              className="travel absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-full bg-white/20"
              style={{ transform: `translateX(${tool === 'pen' ? 0 : 100}%)` }}
            />
            {(
              [
                ['pen', 'Draw', Pencil],
                ['text', 'Write', Type],
              ] as const
            ).map(([id, name, Icon]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={tool === id}
                onClick={() => {
                  endWriting();
                  setTool(id);
                }}
                className="press relative flex h-9 items-center justify-center gap-2 rounded-full px-4 text-[14px] font-semibold outline-none focus-visible:outline-2 focus-visible:outline-white"
              >
                <Icon size={16} strokeWidth={2} aria-hidden="true" />
                {name}
              </button>
            ))}
          </div>
          <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={steps.at === 0} onClick={() => walk(-1)} className={cn(button, 'ms-2')}>
            <Undo2 size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            disabled={steps.at === steps.list.length - 1}
            onClick={() => walk(1)}
            className={button}
          >
            <Redo2 size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => onDone(endWriting())}
          className="press h-10 justify-self-end rounded-full bg-[#25cf72] px-5 text-[14px] font-semibold text-[#04200f] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          {doneLabel}
        </button>
      </header>

      <div className="min-h-0 flex-1 px-6 py-2">
        <div ref={roomRef} className="flex h-full items-center justify-center">
          <div ref={stageRef} className="relative shrink-0 overflow-hidden rounded-lg" style={fit}>
            <img src={url} alt="" draggable={false} className="h-full w-full" />
            <svg
              viewBox={`0 0 ${width} ${height}`}
              onPointerDown={press}
              className={cn('absolute inset-0 h-full w-full touch-none', tool === 'pen' ? 'cursor-crosshair' : 'cursor-text')}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <AnimatePresence initial={false}>
                {marks.map((mark) => {
                  const fade = {
                    initial: mark.id === fresh.current ? (false as const) : { opacity: 0 },
                    animate: { opacity: 1 },
                    exit: { opacity: 0 },
                    transition: scaleTransitionForSlowMo(EXIT, slowMo),
                  };
                  if (mark.kind === 'line') {
                    return (
                      <motion.g key={mark.id} {...fade}>
                        <path d={linePath(mark.points)} stroke={mark.color} strokeWidth={mark.width} />
                      </motion.g>
                    );
                  }
                  if (writing?.id === mark.id) return null;
                  const dir = textDirection(mark.text);
                  return (
                    <motion.g key={mark.id} {...fade}>
                      <text
                        x={mark.x}
                        y={mark.y + mark.size * 0.35}
                        direction={dir}
                        textAnchor="middle"
                        fill={mark.color}
                        stroke={edgeOf(mark.color)}
                        strokeWidth={mark.size / 9}
                        paintOrder="stroke"
                        fontFamily={FONTS[dir]}
                        fontSize={mark.size}
                        fontWeight={600}
                        onPointerDown={(e) => {
                          if (!writing) holdText(e, mark);
                        }}
                        className="cursor-move"
                      >
                        {mark.text}
                      </text>
                    </motion.g>
                  );
                })}
              </AnimatePresence>
              <path ref={liveRef} />
            </svg>
            {writing && (
              <div className="pointer-events-none absolute inset-0">
                <input
                  ref={inputRef}
                  dir="auto"
                  value={writing.text}
                  aria-label="Text on the photo"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setWriting({ ...writing, text: e.target.value })}
                  className="pointer-events-auto absolute bg-transparent p-0 text-center font-semibold outline-none"
                  style={{
                    width: fit.width * 2,
                    height: fontSize * 1.5,
                    left: writing.x * scale - fit.width,
                    top: writing.y * scale - fontSize * 0.75,
                    fontSize,
                    fontFamily: FONTS[textDirection(writing.text)],
                    color,
                    paintOrder: 'stroke',
                    WebkitTextStroke: `${fontSize / 9}px ${edgeOf(color)}`,
                  }}
                />
                <Caret key={writing.id} />
              </div>
            )}
          </div>
        </div>
      </div>

      <footer className="flex h-[72px] shrink-0 items-center justify-center gap-6 px-3">
        <div role="radiogroup" aria-label="Colour" className="flex">
          {COLOURS.map(([value, name]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={color === value}
              aria-label={name}
              title={name}
              // A text being written keeps the focus and takes the colour at once
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => setColor(value)}
              className="group flex h-10 w-9 items-center justify-center outline-none"
            >
              <span
                className="travel h-6 w-6 rounded-full outline-2 outline-offset-2 outline-transparent group-focus-visible:outline-white/60"
                style={{
                  backgroundColor: value,
                  boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 0.35)',
                  transform: color === value ? 'scale(1.3)' : 'none',
                }}
              />
            </button>
          ))}
        </div>
        <div role="radiogroup" aria-label="Size" className="flex rounded-full bg-white/10 p-0.5">
          {SIZES.map(([, name, dot], i) => (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={size === i}
              aria-label={name}
              title={name}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => setSize(i)}
              className="press relative flex h-9 w-10 items-center justify-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-white"
            >
              <span aria-hidden="true" className="travel absolute inset-0 rounded-full bg-white/20" style={{ opacity: size === i ? 1 : 0, transform: size === i ? 'none' : 'scale(0.6)' }} />
              <span aria-hidden="true" className="relative rounded-full bg-white" style={{ width: dot, height: dot }} />
            </button>
          ))}
        </div>
      </footer>
    </div>,
    document.body,
  );
}
