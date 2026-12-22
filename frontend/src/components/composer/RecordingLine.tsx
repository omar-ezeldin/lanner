import { useEffect, useRef } from 'react';
import { SLOT_MS, type Recorder } from '@/lib/recorder';
import { prefersReducedMotion } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

const STEP = 6;
const BAR = 3;
/** A new bar grows out of its dot. */
const GROW_MS = 200;
const CALM_MS = 480;

/**
 * A row of dots across the whole bar. What is said comes in at the right end as
 * bars, and the row moves left with the time. Drawn on a canvas: it changes in
 * every frame, whatever the screen's rate is.
 */
export function RecordingLine({ recorder }: { recorder: Recorder | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useLannerStore((s) => s.theme);
  useEffect(() => {
    const canvas = ref.current;
    const pen = canvas?.getContext('2d');
    if (!canvas || !pen) return;
    const style = getComputedStyle(canvas);
    const voice = style.getPropertyValue('--c-ink2');
    const quiet = style.getPropertyValue('--c-ink3');
    const calm = prefersReducedMotion();
    let frame = 0;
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
      let time = recorder ? (recorder.stoppedAt ?? performance.now()) - recorder.startedAt : 0;
      // Less motion: a step now and then instead of a glide
      if (calm && !recorder?.stoppedAt) time = Math.floor(time / CALM_MS) * CALM_MS;
      const at = time / SLOT_MS;
      const last = Math.ceil(at);
      const levels = recorder?.levels ?? [];
      for (let i = last; ; i -= 1) {
        const x = width - (at - i) * STEP - BAR;
        if (x < -BAR) break;
        const level = i >= 0 ? (levels[i] ?? 0) : 0;
        const age = Math.max(0, Math.min(1, (time - i * SLOT_MS) / GROW_MS));
        const grown = calm ? 1 : 1 - (1 - age) ** 3;
        const tall = BAR + (height - BAR) * level * grown;
        pen.fillStyle = level > 0.04 ? voice : quiet;
        pen.beginPath();
        pen.roundRect(x, (height - tall) / 2, BAR, tall, BAR / 2);
        pen.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [recorder, theme]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="h-7 min-w-0 flex-1 [mask-image:linear-gradient(to_right,transparent,black_28px)]"
    />
  );
}
