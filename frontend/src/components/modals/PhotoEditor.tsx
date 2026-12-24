import { EyeOff, Highlighter, Minus, MoveUpRight, Pencil, Plus, Redo2, Square, Type, Undo2, X } from 'lucide-react';
import { AnimatePresence, motion, usePresence } from 'motion/react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Caret } from '@/components/ui/Caret';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { boxOf, edgeOf, FONTS, inSquares, LIGHT, linePath, marksOf, NO_DRAWING, shapePath, textDirection, type Drawing, type Ends, type Mark } from '@/lib/marks';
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

type Tool = 'pen' | 'light' | 'arrow' | 'box' | 'hide' | 'text';
const TOOLS = [
  ['pen', 'Draw', Pencil],
  ['light', 'Highlight', Highlighter],
  ['arrow', 'Arrow', MoveUpRight],
  ['box', 'Box', Square],
  ['hide', 'Hide', EyeOff],
  ['text', 'Write', Type],
] as const;

/** How the photo is looked at: how much larger, and how far from the middle. */
interface View {
  by: number;
  x: number;
  y: number;
}
const WHOLE: View = { by: 1, x: 0, y: 0 };
const CLOSEST = 8;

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

  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLOURS[0]![0]);
  const [size, setSize] = useState(1);
  const [steps, setSteps] = useState(before);
  const [writing, setWriting] = useState<Writing | null>(null);
  const [fit, setFit] = useState({ width: 0, height: 0 });
  const marks = marksOf(steps);
  const [view, setView] = useState(WHOLE);
  /** Asked for with a button: it glides there. The wheel is followed at once. */
  const [glide, setGlide] = useState(false);
  const [space, setSpace] = useState(false);
  const zoomRef = useRef<HTMLDivElement>(null);
  const hidingId = useId();
  const [squares, setSquares] = useState<string | null>(null);
  const hides = tool === 'hide' || marks.some((m) => m.kind === 'hide');
  useEffect(() => {
    if (!hides || squares) return;
    const img = new Image();
    img.src = url;
    let gone = false;
    img.decode().then(
      () => !gone && setSquares(inSquares(img).toDataURL()),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [hides, squares, url]);

  /** The photo never leaves the room it has. */
  const within = useCallback(
    ({ by, x, y }: View): View => {
      const room = roomRef.current;
      const far = (size: number, space: number) => Math.max(0, (size * by - space) / 2);
      const [fx, fy] = [far(fit.width, room?.clientWidth ?? 0), far(fit.height, room?.clientHeight ?? 0)];
      return { by, x: Math.min(fx, Math.max(-fx, x)), y: Math.min(fy, Math.max(-fy, y)) };
    },
    [fit],
  );
  /** Closer or further, and what is under the pointer stays there. */
  const zoom = useCallback(
    (times: number, at?: { clientX: number; clientY: number }) => {
      const box = roomRef.current?.getBoundingClientRect();
      setGlide(!at);
      setView((v) => {
        const by = Math.min(CLOSEST, Math.max(1, v.by * times));
        const px = at && box ? at.clientX - box.left - box.width / 2 : 0;
        const py = at && box ? at.clientY - box.top - box.height / 2 : 0;
        return within({ by, x: px - ((px - v.x) * by) / v.by, y: py - ((py - v.y) * by) / v.by });
      });
    },
    [within],
  );
  useEffect(() => {
    const back = backRef.current;
    if (!back || !isPresent) return;
    const wheel = (e: WheelEvent) => {
      // Not passive: Ctrl and the wheel would make all of Lanner larger
      e.preventDefault();
      const px = e.deltaMode === 1 ? 33 : 1;
      if (e.ctrlKey || e.metaKey) return zoom(Math.exp(-Math.max(-50, Math.min(50, e.deltaY * px)) * 0.005), e);
      setGlide(false);
      setView((v) => within({ ...v, x: v.x - e.deltaX * px, y: v.y - e.deltaY * px }));
    };
    back.addEventListener('wheel', wheel, { passive: false });
    return () => back.removeEventListener('wheel', wheel);
  }, [isPresent, within, zoom]);
  useEffect(() => setView((v) => within(v)), [within]);
  const drag = (e: React.PointerEvent<Element>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    setGlide(false);
    let [x, y] = [e.clientX, e.clientY];
    const move = (ev: PointerEvent) => {
      const [dx, dy] = [ev.clientX - x, ev.clientY - y];
      [x, y] = [ev.clientX, ev.clientY];
      setView((v) => within({ ...v, x: v.x + dx, y: v.y + dy }));
    };
    const end = () => {
      el.removeEventListener('pointermove', move as EventListener);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
    };
    el.addEventListener('pointermove', move as EventListener);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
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
    // Looked at closely: it leaves from there
    const seen = !isPresent && view.by > 1 ? `translate(${view.x}px, ${view.y}px) scale(${view.by})` : 'none';
    if (!isPresent && zoomRef.current) {
      zoomRef.current.style.transition = 'none';
      zoomRef.current.style.transform = 'none';
    }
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
        [{ transform: midway ? now.transform : isPresent ? away : seen }, { transform: isPresent ? 'none' : away }],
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
      } else if (command && ['+', '=', '-', '0'].includes(e.key)) {
        e.preventDefault();
        if (e.key === '0') {
          setGlide(true);
          setView(WHOLE);
        } else zoom(e.key === '-' ? 1 / 1.5 : 1.5);
      } else if (!writing && e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setSpace(true);
      } else if (!writing && command && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault();
        walk(e.code === 'KeyY' || e.shiftKey ? 1 : -1);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false);
    const onBlur = () => setSpace(false);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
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
    // As thick on the screen as its button says, also close up: that is what one goes close for
    const lineWidth = (SIZES[size]![0] * long * (tool === 'light' ? 3 : 1)) / view.by;
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-opacity', String(tool === 'light' ? LIGHT : 1));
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
      put([...marks, { id, kind: 'line', color, width: lineWidth, points, ...(tool === 'light' && { light: true }) }]);
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
  };

  /** An arrow, a box or a hidden part: pulled from one corner to the other. */
  const pull = (e: React.PointerEvent<SVGSVGElement>, kind: 'arrow' | 'box' | 'hide') => {
    const svg = e.currentTarget;
    svg.setPointerCapture(e.pointerId);
    const line = liveRef.current!;
    const lineWidth = (SIZES[size]![0] * long) / view.by;
    const [x, y] = pointOf(e);
    let ends: Ends = [x, y, x, y];
    line.setAttribute('stroke', kind === 'hide' ? '#ffffff' : color);
    line.setAttribute('stroke-opacity', '1');
    line.setAttribute('stroke-width', String(kind === 'hide' ? 2 / (scale * view.by) : lineWidth));
    const move = (ev: PointerEvent) => {
      const [x2, y2] = pointOf(ev);
      ends = [x, y, x2, y2];
      line.setAttribute('d', shapePath(kind, ends, lineWidth));
    };
    const end = () => {
      svg.removeEventListener('pointermove', move);
      svg.removeEventListener('pointerup', end);
      svg.removeEventListener('pointercancel', end);
      // Only pressed: nothing was meant yet
      if (Math.hypot(ends[2] - x, ends[3] - y) * scale * view.by < 6) return line.setAttribute('d', '');
      const id = nextId.current++;
      fresh.current = id;
      if (kind === 'hide') {
        // Never past the photo
        const cut = (n: number, most: number) => Math.min(most, Math.max(0, n));
        put([...marks, { id, kind, ends: [cut(ends[0], width), cut(ends[1], height), cut(ends[2], width), cut(ends[3], height)] }]);
      } else put([...marks, { id, kind, color, width: lineWidth, ends }]);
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
      moved ||= Math.hypot(dx, dy) * scale * view.by > 4;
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
    if (!isPresent) return;
    if (e.button === 1 || (e.button === 0 && space)) {
      e.preventDefault();
      return drag(e);
    }
    if (e.button !== 0) return;
    // The input keeps the focus until it is decided what this press means
    e.preventDefault();
    if (writing) {
      endWriting();
      return;
    }
    if (tool === 'pen' || tool === 'light') draw(e);
    else if (tool !== 'text') pull(e, tool);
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
      <header className={cn('relative z-10 grid h-[60px] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-3', view.by > 1 && 'bg-[#080b0a]')}>
        <button type="button" aria-label="Close without the changes" title="Close (Esc)" onClick={leave} className={button}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <div className="flex items-center gap-1">
          <div role="radiogroup" aria-label="Tool" className="relative grid grid-cols-6 rounded-full bg-white/10 p-0.5">
            <span
              aria-hidden="true"
              className="travel absolute inset-y-0.5 left-0.5 w-[calc((100%-4px)/6)] rounded-full bg-white/20"
              style={{ transform: `translateX(${TOOLS.findIndex(([id]) => id === tool) * 100}%)` }}
            />
            {TOOLS.map(([id, name, Icon]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={tool === id}
                aria-label={name}
                title={name}
                onClick={() => {
                  endWriting();
                  setTool(id);
                }}
                className="press relative flex h-9 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-semibold outline-none focus-visible:outline-2 focus-visible:outline-white"
              >
                <Icon size={16} strokeWidth={2} aria-hidden="true" />
                <span className="max-[960px]:hidden">{name}</span>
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
          <div ref={zoomRef} className={cn('shrink-0', glide && 'travel')} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.by})` }}>
          <div ref={stageRef} className="relative shrink-0 overflow-hidden rounded-lg" style={fit}>
            <img src={url} alt="" draggable={false} className="h-full w-full" />
            <svg
              viewBox={`0 0 ${width} ${height}`}
              onPointerDown={press}
              className={cn('absolute inset-0 h-full w-full touch-none', space ? 'cursor-grab active:cursor-grabbing' : tool === 'text' ? 'cursor-text' : 'cursor-crosshair')}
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
                        <path d={linePath(mark.points)} stroke={mark.color} strokeWidth={mark.width} strokeOpacity={mark.light ? LIGHT : 1} />
                      </motion.g>
                    );
                  }
                  if (mark.kind === 'hide') {
                    const clip = `${hidingId}-${mark.id}`;
                    return (
                      <motion.g key={mark.id} {...fade}>
                        <clipPath id={clip}>
                          <rect {...boxOf(mark.ends)} />
                        </clipPath>
                        {/* Never seen through, also before the squares are there */}
                        <rect {...boxOf(mark.ends)} fill="#444" />
                        {squares && <image href={squares} width={width} height={height} preserveAspectRatio="none" clipPath={`url(#${clip})`} style={{ imageRendering: 'pixelated' }} />}
                      </motion.g>
                    );
                  }
                  if (mark.kind !== 'text') {
                    return (
                      <motion.g key={mark.id} {...fade}>
                        <path d={shapePath(mark.kind, mark.ends, mark.width)} stroke={mark.color} strokeWidth={mark.width} />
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
                          if (!writing && e.button === 0) holdText(e, mark);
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
      </div>

      <footer className={cn('relative z-10 flex h-[72px] shrink-0 items-center justify-center gap-6 px-3', view.by > 1 && 'bg-[#080b0a]')}>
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
        <div role="group" aria-label="Zoom" className="flex items-center rounded-full bg-white/10 p-0.5">
          <button type="button" aria-label="Zoom out" title="Zoom out (Ctrl and the wheel)" disabled={view.by <= 1} onClick={() => zoom(1 / 1.5)} className={cn(button, 'h-9 w-9')}>
            <Minus size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`${Math.round(view.by * 100)}%, show all of it`}
            title="Show all of it (Ctrl+0)"
            onClick={() => {
              setGlide(true);
              setView(WHOLE);
            }}
            className="press h-9 w-14 rounded-full text-[13px] font-semibold tabular-nums outline-none hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white"
          >
            {Math.round(view.by * 100)}%
          </button>
          <button type="button" aria-label="Zoom in" title="Zoom in (Ctrl and the wheel). Hold Space and drag to move" disabled={view.by >= CLOSEST} onClick={() => zoom(1.5)} className={cn(button, 'h-9 w-9')}>
            <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </footer>
    </div>,
    document.body,
  );
}
