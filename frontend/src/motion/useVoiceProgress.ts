import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { GLIDE, prefersReducedMotion, SLOW_MO_FACTOR } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

interface VoiceProgress {
  durationMs: number;
  playing: boolean;
  /** The place the store knows: where it was paused, or where somebody clicked. */
  saved: number;
  speed: number;
  /** Called when the place changes by a whole second or percent, not every frame. */
  onShow: (ratio: number) => void;
  onFinished: () => void;
}

const clamp = (ratio: number) => Math.max(0, Math.min(1, ratio));

/**
 * Where a voice message is, and the line that shows it.
 *
 * The line creeps a few pixels a second. Written from JavaScript it would be put
 * on whole pixels and tick; as one long browser animation it glides, at the
 * screen's own rate, also while the app is busy. A jump (a click, the end) is a
 * short glide at the start of that same animation.
 */
export function useVoiceProgress({ durationMs, playing, saved, speed, onShow, onFinished }: VoiceProgress) {
  const windowRef = useRef<HTMLDivElement>(null);
  const barsRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const place = useRef({ ratio: saved, since: null as number | null, perMs: 0 });
  const animations = useRef<Animation[]>([]);
  const savedBefore = useRef(saved);
  const wasPlaying = useRef(false);

  const now = useCallback(() => {
    const { ratio, since, perMs } = place.current;
    return since === null ? ratio : clamp(ratio + (performance.now() - since) * perMs);
  }, []);

  /** Draws the line from where it is seen now to `ratio`, and on from there while it plays. */
  const show = useCallback((ratio: number, perMs: number, glide: boolean) => {
    // The window slides one way and the bars in it the other, so they stand still
    const parts: Array<[HTMLElement | null, (r: number) => string]> = [
      [windowRef.current, (r) => `translate3d(${(r - 1) * 100}%, 0, 0)`],
      [barsRef.current, (r) => `translate3d(${(1 - r) * 100}%, 0, 0)`],
      [lineRef.current, (r) => `translate3d(${r * 100}%, 0, 0)`],
    ];
    const line = lineRef.current;
    const canPlay = line && typeof line.animate === 'function';
    let seen = ratio;
    if (canPlay && animations.current.length > 0) {
      seen = new DOMMatrixReadOnly(getComputedStyle(line).transform).m41 / (line.offsetWidth || 1);
    } else if (line) {
      seen = Number(line.dataset.at ?? ratio);
    }
    for (const animation of animations.current) animation.cancel();
    animations.current = [];
    if (line) line.dataset.at = String(ratio);
    for (const [el, at] of parts) if (el) el.style.transform = at(ratio);
    if (!canPlay) return;

    const slow = useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1;
    const jump = glide && Math.abs(seen - ratio) > 0.004 && !prefersReducedMotion();
    const glideMs = jump ? GLIDE.duration * 1000 * slow : 0;
    const restMs = perMs > 0 ? (1 - ratio) / perMs : 0;
    const total = Math.max(glideMs, restMs);
    if (total <= 0) return;
    const easing = `cubic-bezier(${GLIDE.ease.join(', ')})`;
    for (const [el, at] of parts) {
      if (!el) continue;
      const frames: Keyframe[] = [{ transform: at(jump ? seen : ratio), easing: jump ? easing : 'linear' }];
      if (jump && glideMs < total) {
        frames.push({ transform: at(ratio + glideMs * perMs), offset: glideMs / total });
      }
      frames.push({ transform: at(perMs > 0 ? 1 : ratio) });
      animations.current.push(
        el.animate(frames, { duration: total, fill: perMs > 0 ? 'forwards' : 'none' }),
      );
    }
    const mine = animations.current;
    const first = mine[0];
    if (first && perMs === 0) {
      first.onfinish = () => {
        if (animations.current === mine) animations.current = [];
      };
    }
  }, []);

  const start = useCallback(
    (ratio: number, glide = true) => {
      const perMs = playing ? speed / Math.max(1000, durationMs) : 0;
      place.current = { ratio: clamp(ratio), since: playing ? performance.now() : null, perMs };
      show(place.current.ratio, perMs, glide);
      onShow(place.current.ratio);
    },
    [durationMs, onShow, playing, show, speed],
  );

  // Play, pause, another speed, or another place from outside
  useLayoutEffect(() => {
    const moved = saved !== savedBefore.current || !wasPlaying.current || !playing;
    savedBefore.current = saved;
    wasPlaying.current = playing;
    start(moved ? saved : place.current.ratio);
    return () => {
      place.current = { ratio: now(), since: null, perMs: 0 };
    };
  }, [now, playing, saved, start]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const ratio = now();
      onShow(ratio);
      if (ratio >= 1) onFinished();
      else frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [now, onFinished, onShow, playing, speed]);

  return { windowRef, barsRef, lineRef, now, moveTo: start };
}
