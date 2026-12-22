import { useEffect, useRef } from 'react';
import { useLannerStore } from '@/store/useLannerStore';
import { SLOW_MO_FACTOR } from '@/motion/springs';

type Field = HTMLInputElement | HTMLTextAreaElement;

const WIDTH = 2;
/** Takes no room, but gives an empty field or line a place to measure. */
const NOTHING = '\u200b';
/** Laying out a longer text a second time takes longer than a letter may. The browser's own cursor does then. */
const TOO_LONG = 5000;
const COPIED = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontVariantNumeric',
  'fontFeatureSettings',
  'letterSpacing',
  'wordSpacing',
  'textIndent',
  'tabSize',
  'unicodeBidi',
  'direction',
  'textAlign',
] as const;

/** On for half a second, softly off and on again. After ten rounds it rests. */
const BLINK: Keyframe[] = [
  { opacity: 1, offset: 0 },
  { opacity: 1, offset: 0.45 },
  { opacity: 0, offset: 0.55 },
  { opacity: 0, offset: 0.9 },
  { opacity: 1, offset: 1 },
];

/**
 * The text cursor, sliding to its next place instead of jumping. Put it right
 * after an input or a textarea, in a positioned parent. The browser doesn't say
 * where its own cursor is, so the text is laid out a second time, unseen, and
 * measured there. That also gets Arabic, mixed lines and wrapping right.
 */
export function Caret() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const caret = ref.current;
    const field = caret?.previousElementSibling as Field | null;
    // Without a layout (tests) the browser's own cursor stays
    if (!caret || !field || typeof Range.prototype.getClientRects !== 'function') return;
    const line = caret.firstElementChild as HTMLElement;
    const many = field instanceof HTMLTextAreaElement;

    const mirror = document.createElement('div');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.dir = field.dir;
    mirror.style.cssText = `position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;overflow-wrap:break-word;white-space:${many ? 'pre-wrap' : 'pre'}`;
    const text = document.createTextNode('');
    mirror.append(text);
    document.body.append(mirror);

    const blink = line.animate?.(BLINK, { duration: 1100, iterations: 10 });
    blink?.cancel();
    let frame = 0;
    let shown = false;
    let last = '';

    const place = (slide: boolean) => {
      const from = field.selectionStart;
      // A password's dots can't be measured, a selection has no cursor
      const mine = field.type !== 'password' && field.value.length <= TOO_LONG;
      field.style.caretColor = mine ? 'transparent' : '';
      const show = mine && document.activeElement === field && from !== null && from === field.selectionEnd;
      if (!show) {
        shown = false;
        last = '';
        caret.style.opacity = '0';
        blink?.cancel();
        if (field.value.length > TOO_LONG && text.data) text.data = '';
        return;
      }

      const style = getComputedStyle(field);
      for (const name of COPIED) mirror.style[name] = style[name];
      const padX = parseFloat(style.paddingLeft);
      const padY = parseFloat(style.paddingTop);
      // For an input Chrome counts the padding into its client box, so that is worked out here
      const edgeX = parseFloat(style.borderLeftWidth) || 0;
      const edgeY = parseFloat(style.borderTopWidth) || 0;
      const roomX = many ? field.clientWidth : field.offsetWidth - edgeX - (parseFloat(style.borderRightWidth) || 0);
      const roomY = many ? field.clientHeight : field.offsetHeight - edgeY - (parseFloat(style.borderBottomWidth) || 0);
      const width = roomX - padX - parseFloat(style.paddingRight);
      const height = roomY - padY - parseFloat(style.paddingBottom);
      const row = many ? parseFloat(style.lineHeight) || height : height;
      mirror.style.width = `${width}px`;
      mirror.style.lineHeight = `${row}px`;
      const value = field.value + NOTHING;
      if (text.data !== value) text.data = value;

      const box = mirror.getBoundingClientRect();
      const at = placeOf(text, from);
      const y = Math.floor((at.y - box.top) / row) * row - field.scrollTop;
      const x = Math.max(0, Math.min(at.x - box.left - field.scrollLeft, width - 1));

      // From the bottom: the message box grows upwards, and the last line stays
      const tall = Math.round(parseFloat(style.fontSize) * 1.3);
      const left = field.offsetLeft + edgeX + padX + x;
      const up = roomY - padY - y - (row + tall) / 2;
      const inside = up > -tall / 2 && up < roomY - tall / 2;
      const parent = field.offsetParent as HTMLElement | null;
      const end = field.offsetTop + edgeY + roomY;
      caret.style.bottom = `${(parent?.clientHeight ?? end) - end}px`;
      caret.style.height = `${tall}px`;
      caret.style.opacity = inside ? '1' : '0';
      const to = `translate3d(${left}px, ${-up}px, 0)`;
      if (to === last) return;
      const slow = useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1;
      caret.style.transitionDuration = shown && slide ? `${90 * slow}ms` : '0s';
      caret.style.transform = to;
      last = to;
      shown = true;
      // It stays on while it moves
      blink?.cancel();
      blink?.play();
    };

    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => place(true));
    };
    const now = () => place(false);
    // The chat list may be scrolled by typing too; only a moved text is followed at once
    const onSelect = () => {
      if (document.activeElement === field) soon();
    };
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(now);
    watch?.observe(field);
    document.addEventListener('selectionchange', onSelect);
    field.addEventListener('selectionchange', soon);
    field.addEventListener('input', soon);
    field.addEventListener('focus', now);
    field.addEventListener('blur', now);
    field.addEventListener('scroll', now);
    void document.fonts?.ready.then(now);
    now();
    // React sets a value without an event: sending empties the box
    const poll = useLannerStore.subscribe(onSelect);
    return () => {
      cancelAnimationFrame(frame);
      watch?.disconnect();
      document.removeEventListener('selectionchange', onSelect);
      field.removeEventListener('selectionchange', soon);
      field.removeEventListener('input', soon);
      field.removeEventListener('focus', now);
      field.removeEventListener('blur', now);
      field.removeEventListener('scroll', now);
      poll();
      blink?.cancel();
      mirror.remove();
      field.style.caretColor = '';
    };
  }, []);

  return (
    <span ref={ref} aria-hidden="true" className="caret pointer-events-none absolute left-0 opacity-0" style={{ width: WIDTH }}>
      <span className="block h-full w-full rounded-full bg-green-text" />
    </span>
  );
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufefc]/;
const STRONG = /\p{L}/u;

function charBox(text: Text, from: number, to: number): DOMRect | undefined {
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  const rects = range.getClientRects();
  return rects[rects.length - 1];
}

/**
 * The cursor stands behind the letter before it, or, at the start of a line, in
 * front of the next one. Where Arabic and Latin meet these are two places; like
 * the browser, take the one that belongs to the line's own direction.
 */
function placeOf(text: Text, at: number): { x: number; y: number } {
  const all = text.data;
  const lineStart = all.lastIndexOf('\n', at - 1) + 1;
  const lineEnd = all.indexOf('\n', at);
  const line = all.slice(at === 0 ? 0 : lineStart, lineEnd === -1 ? undefined : lineEnd);
  const base = RTL.test(line.match(STRONG)?.[0] ?? '');
  const starts = at === 0 || lineStart === at;
  const middle = (r: DOMRect) => r.top + r.height / 2;

  if (starts) {
    const next = charBox(text, at, at + 1);
    if (!next) return { x: 0, y: 0 };
    const char = all[at]!;
    const rtl = STRONG.test(char) ? RTL.test(char) : base;
    return { x: rtl ? next.right : next.left, y: middle(next) };
  }
  const before = all[at - 1]!;
  const after = all[at]!;
  const here = charBox(text, at, at);
  if (here && /[\p{L}\d]/u.test(before + after)) {
    const other = (c: string) => (base ? /[\p{L}\d]/u.test(c) && !RTL.test(c) : RTL.test(c));
    // 10:30 and 2.5 are one number
    const inNumber = /\d[.,:]\d/.test(all.slice(Math.max(0, at - 2), at + 2));
    if (!inNumber && other(before) !== other(after)) {
      // The one of the two that runs with the line; a pair of a letter's halves never gets here
      const own = other(before) ? charBox(text, at, at + 1) : charBox(text, at - 1, at);
      if (own && own.width > 0 && Math.abs(middle(own) - middle(here)) < own.height / 2) {
        const right = other(before) === base;
        return { x: right ? own.right : own.left, y: middle(own) };
      }
    }
  }
  return here ? { x: here.left, y: middle(here) } : { x: 0, y: 0 };
}
