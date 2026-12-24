import { cubicBezier } from 'motion/react';
import { useEffect, useRef } from 'react';
import { formatDuration } from '@/lib/format';
import { SLOT_MS, type Recorder } from '@/lib/recorder';
import type { ListenBack } from '@/lib/useListenBack';
import { DRAG_FROM_PX, GLIDE, prefersReducedMotion, SLOW_MO_FACTOR } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

const STEP = 6;
const BAR = 3;
/** A new bar grows out of its dot. */
const GROW_MS = 200;
const CALM_MS = 480;
const TURN_MS = 260;
const FADE = 28;
const glide = cubicBezier(...GLIDE.ease);

/**
 * It begins empty. What is said comes in at the right end as bars (a dot where
 * nothing is), and the row moves left with the time, its beginning in front. Paused, it becomes the whole
 * recording, to listen to; going on turns it back. Drawn on a canvas: it changes
 * in every frame, whatever the screen's rate is.
 */
export function RecordingLine({
  recorder,
  whole,
  listen,
}: {
  recorder: Recorder | null;
  /** Shows all of it, and a click goes to that place. */
  whole: boolean;
  listen: ListenBack;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const theme = useLannerStore((s) => s.theme);
  const now = useRef({ whole, listen, turned: whole ? 1 : 0 });
  const press = useRef<{ x: number; dragged: boolean } | null>(null);
  useEffect(() => {
    now.current.whole = whole;
    now.current.listen = listen;
  });
  useEffect(() => {
    const canvas = ref.current;
    const pen = canvas?.getContext('2d');
    if (!canvas || !pen) return;
    const style = getComputedStyle(canvas);
    const voice = style.getPropertyValue('--c-ink2');
    const quiet = style.getPropertyValue('--c-ink3');
    const heard = style.getPropertyValue('--c-green-text');
    const calm = prefersReducedMotion();
    let frame = 0;
    let last = performance.now();
    /** The place of the last frame, and how far behind it the line is still seen. */
    let was = 0;
    let behind = { by: 0, since: 0 };
    const seen = (time: number, passed: number, slow: number) => {
      const { place, playing } = now.current.listen;
      const at = place();
      const left = () => behind.by * (1 - glide(Math.min(1, (time - behind.since) / (GLIDE.duration * 1000 * slow))));
      const jump = at - was - (playing ? passed / Math.max(1, recorder?.time() ?? 1) : 0);
      // A click, an arrow key, the end: it glides there. A finger is followed exactly
      if (calm || press.current?.dragged) behind.by = 0;
      else if (Math.abs(jump) > 0.01) behind = { by: left() - jump, since: time };
      was = at;
      return Math.max(0, Math.min(1, at + left()));
    };

    const bar = (x: number, height: number, tall: number, colour: string) => {
      pen.fillStyle = colour;
      pen.beginPath();
      pen.roundRect(x, (height - tall) / 2, BAR, tall, BAR / 2);
      pen.fill();
    };
    /** The newest at the right end. */
    const running = (width: number, height: number, seen: number) => {
      let time = recorder?.time() ?? 0;
      // Less motion: a step now and then instead of a glide
      if (calm && recorder?.live()) time = Math.floor(time / CALM_MS) * CALM_MS;
      const at = time / SLOT_MS;
      const levels = recorder?.levels ?? [];
      for (let i = Math.ceil(at); i >= 0; i -= 1) {
        const x = width - (at - i) * STEP - BAR;
        if (x < -BAR) break;
        const level = levels[i] ?? 0;
        const age = Math.max(0, Math.min(1, (time - i * SLOT_MS) / GROW_MS));
        const grown = calm ? 1 : 1 - (1 - age) ** 3;
        pen.globalAlpha = seen * Math.max(0, Math.min(1, x / FADE));
        bar(x, height, BAR + (height - BAR) * level * grown, level > 0.04 ? voice : quiet);
      }
    };
    /** From the first word to the last, as wide as the line. */
    const all = (width: number, height: number, seen: number, grown: number, place: number) => {
      const levels = recorder?.levels ?? [];
      const count = Math.max(1, Math.floor((width + STEP - BAR) / STEP));
      for (let i = 0; i < count; i += 1) {
        const from = Math.floor((i * levels.length) / count);
        const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / count));
        let level = 0;
        for (let k = from; k < to; k += 1) level = Math.max(level, levels[k] ?? 0);
        pen.globalAlpha = seen;
        bar(i * STEP, height, BAR + (height - BAR) * level * grown, (i * STEP + BAR / 2) / width < place ? heard : quiet);
      }
      if (place > 0) {
        pen.globalAlpha = seen;
        pen.fillStyle = heard;
        pen.beginPath();
        pen.roundRect(Math.min(width - 2, place * width - 1), 0, 2, height, 1);
        pen.fill();
      }
    };

    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, width, height);
      const time = performance.now();
      const slow = useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1;
      const step = (time - last) / (TURN_MS * slow);
      const place = seen(time, time - last, slow);
      last = time;
      const s = now.current;
      s.turned = Math.max(0, Math.min(1, s.turned + (s.whole ? step : -step)));
      // One goes before the other comes, so they are never on top of each other
      const out = Math.max(0, 1 - s.turned * 2);
      const come = Math.max(0, s.turned * 2 - 1);
      if (out > 0) running(width, height, out);
      if (come > 0) all(width, height, come, calm ? 1 : 1 - (1 - come) ** 3, place);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [recorder, theme]);

  // What a screen reader is told: a few times a second is enough
  useEffect(() => {
    const show = () => {
      const box = boxRef.current;
      if (!box || !whole) return;
      box.setAttribute('aria-valuenow', String(Math.round(listen.place() * 100)));
      box.setAttribute('aria-valuetext', formatDuration(listen.place() * (recorder?.time() ?? 0)));
    };
    show();
    const id = window.setInterval(show, 250);
    return () => window.clearInterval(id);
  }, [listen, recorder, whole]);

  const to = (e: React.PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    listen.seek((e.clientX - box.left) / box.width);
  };
  return (
    <div
      ref={boxRef}
      className={`flex h-10 min-w-0 flex-1 items-center rounded-md outline-offset-2 focus-visible:outline-2 focus-visible:outline-green-text ${whole ? 'cursor-pointer touch-none' : ''}`}
      {...(whole && {
        role: 'slider',
        tabIndex: 0,
        'aria-label': 'Place in the recording',
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        // The box keeps the focus: Enter sends
        onPointerDown: (e: React.PointerEvent) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture?.(e.pointerId);
          press.current = { x: e.clientX, dragged: false };
          to(e);
        },
        onPointerMove: (e: React.PointerEvent) => {
          const from = press.current;
          if (!from || (!from.dragged && Math.abs(e.clientX - from.x) < DRAG_FROM_PX)) return;
          from.dragged = true;
          to(e);
        },
        onPointerUp: () => {
          press.current = null;
        },
        onPointerCancel: () => {
          press.current = null;
        },
        onKeyDown: (e: React.KeyboardEvent) => {
          const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!by) return;
          e.preventDefault();
          listen.seek(listen.place() + (by * 3000) / Math.max(1, recorder?.time() ?? 1));
        },
      })}
    >
      <canvas ref={ref} aria-hidden="true" className="h-7 w-full" />
    </div>
  );
}
