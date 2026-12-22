import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { keepStart, lastStart, leftOf, spanOf, START_STEPS, START_WORDS, type StartStep, type Took } from '@/lib/starting';
import { useLannerStore } from '@/store/useLannerStore';

// One start has one clock, whoever shows it. The page itself began a little earlier
const last = lastStart();
const began: Partial<Record<StartStep | 'end', number>> = { app: 0 };
useLannerStore.subscribe((s, before) => {
  if (s.starting === before.starting || began.end !== undefined) return;
  if (s.starting) began[s.starting] ??= performance.now();
  else if (began.chats !== undefined) {
    began.end = performance.now();
    const took = {} as Took;
    START_STEPS.forEach((step, i) => (took[step] = Math.round((began[START_STEPS[i + 1] ?? 'end'] ?? 0) - (began[step] ?? 0))));
    if (START_STEPS.every((step) => took[step] >= 0)) keepStart(took);
  }
});

/** How far the start is. A step ends when it really has; in between the bar goes as fast as last time. */
export function StartBar() {
  const step = useLannerStore((s) => s.starting);
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || !step) return;
    const { from, to, ms } = spanOf(step, last);
    const inStep = performance.now() - (began[step] ?? 0);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = new DOMMatrix(getComputedStyle(el).transform).a;
    const start = Math.max(now, from, still ? 0 : from + (to - from) * Math.min(1, inStep / ms));
    el.style.transition = 'none';
    el.style.transform = `scaleX(${start})`;
    if (still) return;
    void el.offsetWidth;
    el.parentElement!.style.setProperty('--late', `${Math.max(120, ms - inStep) + 250}ms`);
    el.style.transition = `transform ${Math.max(120, ms - inStep)}ms linear`;
    el.style.transform = `scaleX(${Math.max(start, to)})`;
  }, [step]);
  if (!step) return null;
  return (
    <div
      role="progressbar"
      aria-label="Starting"
      aria-valuemin={0}
      aria-valuemax={START_STEPS.length}
      aria-valuenow={START_STEPS.indexOf(step)}
      aria-valuetext={START_WORDS[step]}
      className="h-full"
    >
      <div ref={bar} data-loading className="h-full w-full origin-left rounded-full bg-green-text" style={{ transform: 'scaleX(0)' }} />
      {/* Longer than last time the bar has nowhere to go: a light says that it still works */}
      <div key={step} aria-hidden="true" className="start-light relative -mt-[3px] h-full w-1/4 rounded-full bg-white/50" />
    </div>
  );
}

/** What is being done, and how long it still takes when last time tells. */
export function StartWords({ short = false }: { short?: boolean }) {
  const step = useLannerStore((s) => s.starting) ?? 'chats';
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(tick);
  }, []);
  const left = leftOf(step, now - (began[step] ?? now), last);
  const seconds = left === null ? 0 : Math.ceil(left / 1000);
  const late = last !== null && left === null;
  if (short) return <>{START_WORDS[step]}</>;
  return (
    <>
      {START_WORDS[step]}
      <span className="mt-1 block h-5 text-[13px] text-ink3 tabular-nums">
        {late ? 'Longer than last time' : seconds >= 2 ? `About ${seconds} seconds left` : ''}
      </span>
    </>
  );
}
