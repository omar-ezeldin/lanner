import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { cn } from '@/lib/cn';
import { markPieces, type Look } from '@/lib/markup';

/** As in Caret: a longer text would be laid out twice for every letter. */
const TOO_LONG = 5000;

/**
 * None of these may change how wide a letter is, or the text would no longer lie on the one in
 * the box: bold is drawn thicker, and code keeps the font.
 */
const LOOKS: Record<Look, string> = {
  mark: 'text-ink3',
  bold: '[-webkit-text-stroke:0.55px_currentColor]',
  italic: 'italic',
  struck: 'line-through',
  code: 'rounded-[4px] bg-inset text-green-text',
  quote: 'text-ink2',
  link: 'text-(--c-link)',
};

/**
 * WhatsApp's marks, seen while they are written. The message box stays an ordinary one, with its
 * own cursor, undo and paste; only its letters are hidden while the same text is drawn over them.
 */
export function LiveMarks({ text, field }: { text: string; field: RefObject<HTMLTextAreaElement | null> }) {
  const pieces = useMemo(() => {
    if (text.length > TOO_LONG || !/[*_~`>\-•]|\d\.|https?:/.test(text)) return null;
    const all = markPieces(text);
    return all.some((p) => p.looks.length) ? all : null;
  }, [text]);
  const inner = useRef<HTMLDivElement>(null);
  const on = pieces !== null;

  useLayoutEffect(() => {
    const el = field.current;
    const over = inner.current;
    if (!on || !el || !over) return;
    // A scrollbar takes its room from the text
    const fit = () => {
      over.style.width = `${el.clientWidth}px`;
      over.style.transform = `translateY(${-el.scrollTop}px)`;
    };
    // The keys for the side move the box's text (lib/textSide): this lies over it
    const turn = () => {
      over.dir = el.dir;
      over.style.unicodeBidi = el.dir === 'auto' ? '' : 'normal';
    };
    turn();
    const sides = new MutationObserver(turn);
    sides.observe(el, { attributeFilter: ['dir'] });
    fit();
    el.classList.add('letters-hidden');
    el.addEventListener('scroll', fit);
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    watch?.observe(el);
    return () => {
      el.classList.remove('letters-hidden');
      el.removeEventListener('scroll', fit);
      watch?.disconnect();
      sides.disconnect();
    };
  }, [on, field]);

  if (!pieces) return null;
  return (
    <div aria-hidden="true" data-live-marks className="pointer-events-none absolute inset-0 overflow-hidden">
      <div
        ref={inner}
        dir="auto"
        className="px-1.5 py-[9px] text-start text-[15px] leading-[22px] break-words whitespace-pre-wrap text-ink [unicode-bidi:plaintext]"
      >
        {pieces.map((p, i) => (
          <span key={i} className={cn(p.looks.map((l) => LOOKS[l]))}>
            {p.text}
          </span>
        ))}
        {/* An empty last line has its height too */}
        {'\u200b'}
      </div>
    </div>
  );
}
