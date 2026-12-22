import { GLIDE, playGlide, prefersReducedMotion, SLOW_MO_FACTOR } from '@/motion/springs';

const R = 10;
const TAIL_W = 9;
const TAIL_H = 13;

/** A bubble with its tail as one outline: the tail keeps its shape while the rest grows. */
function outline(w: number, h: number): string {
  const r = Math.min(R, w / 2, h / 2);
  return `path("M ${-TAIL_W} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${TAIL_H} L ${-TAIL_W} 0 Z")`;
}

/** A box that became wider opens from the size it had, at the same corner. */
export function playOpenFrom(box: HTMLElement, from: { width: number; height: number }, slowMo: boolean): (() => void) | undefined {
  if (typeof box.animate !== 'function' || prefersReducedMotion()) return;
  const open = playGlide(box, [{ clipPath: outline(from.width, from.height) }, { clipPath: outline(box.offsetWidth, box.offsetHeight) }], slowMo);
  return () => open.cancel();
}

/**
 * The typing bubble becomes the message: the message opens from that size at the
 * same corner while the dots fade into its words. Something without a bubble of
 * its own (a sticker) only fades over. Returns what stops it.
 */
export function playGrowFrom(bubble: HTMLElement, from: { width: number; height: number; x?: number }, slowMo: boolean): () => void {
  if (typeof bubble.animate !== 'function') return () => {};
  const still = prefersReducedMotion();
  const all: Animation[] = [];
  const time = GLIDE.duration * 1000 * (slowMo ? SLOW_MO_FACTOR : 1);
  const boxed = getComputedStyle(bubble).backgroundColor !== 'rgba(0, 0, 0, 0)' || bubble.querySelector('.photo-edge') !== null;
  if (!still && boxed) {
    all.push(
      playGlide(
        bubble,
        [{ clipPath: outline(from.width, from.height) }, { clipPath: outline(bubble.offsetWidth, bubble.offsetHeight) }],
        slowMo,
      ),
    );
  }
  // In a group the pictures of those who write stood before it
  if (!still && from.x) all.push(playGlide(bubble, [{ transform: `translateX(${from.x}px)` }, { transform: 'none' }], slowMo));
  for (const part of bubble.children) {
    if (part.matches('.bubble-tail')) continue;
    const old = part.matches('[data-was-typing]');
    all.push(
      part.animate([{ opacity: old ? 1 : 0 }, { opacity: old ? 0 : 1 }], {
        duration: time * (old ? 0.45 : 0.7),
        delay: old ? 0 : time * 0.2,
        easing: 'ease-out',
        fill: 'both',
      }),
    );
  }
  return () => all.forEach((a) => a.cancel());
}
