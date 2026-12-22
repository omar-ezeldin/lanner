import { Check, ChevronRight, type LucideIcon } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { usePopPresence } from '@/motion/usePopPresence';

const OPEN_AFTER = 90;
const CLOSE_AFTER = 220;

/** An item with its own small menu beside it. Rest on it, click it, or press the right arrow. */
export function SubMenu({
  icon: Icon,
  label,
  danger,
  children,
}: {
  icon: LucideIcon;
  label: string;
  danger?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<false | 'pointer' | 'key'>(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const later = (next: false | 'pointer', ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen((now) => (next && now ? now : next)), ms);
  };
  return (
    <div
      ref={wrapRef}
      className="relative"
      onPointerEnter={(e) => e.pointerType !== 'touch' && later('pointer', OPEN_AFTER)}
      onPointerLeave={(e) => e.pointerType !== 'touch' && later(false, CLOSE_AFTER)}
    >
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open !== false}
        onClick={(e) => {
          window.clearTimeout(timer.current);
          // With the mouse it is open already; the keys open and close it
          if (e.detail > 0) setOpen('pointer');
          else setOpen((now) => (now ? false : 'key'));
        }}
        className={cn(
          'flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-start text-[14px] outline-none hover:bg-hover focus:bg-hover',
          danger ? 'text-danger' : 'text-ink',
          open && 'bg-hover',
        )}
      >
        <Icon size={17} strokeWidth={1.75} aria-hidden="true" className={danger ? '' : 'text-ink2'} />
        <span className="flex-1">{label}</span>
        <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" className="-me-1 text-ink3" />
      </button>
      <AnimatePresence>
        {open && (
          <Flyout key="sub" label={label} byKey={open === 'key'} from={wrapRef}>
            {children}
          </Flyout>
        )}
      </AnimatePresence>
    </div>
  );
}

function Flyout({
  label,
  byKey,
  from,
  children,
}: {
  label: string;
  byKey: boolean;
  from: React.RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const { ref } = usePopPresence<HTMLDivElement>('scale(0.9)');
  useLayoutEffect(() => {
    const el = ref.current;
    const box = from.current?.getBoundingClientRect();
    if (!el || !box) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    const right = box.right + w + 8 <= window.innerWidth;
    // On the side with room; on a phone it lies over the menu
    const x = right ? box.right + 2 : Math.max(8, box.left - w - 2);
    const y = Math.max(8, Math.min(box.top - 6, window.innerHeight - h - 8));
    el.style.left = `${x - box.left}px`;
    el.style.top = `${y - box.top}px`;
    el.style.transformOrigin = `${right ? 0 : w}px ${box.top + 18 - y}px`;
    if (byKey) el.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    // Where it opened is where it stays
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className="absolute z-10 max-h-[60vh] w-max min-w-[160px] max-w-[260px] overflow-y-auto rounded-xl bg-raised p-1.5 shadow-(--c-shadow)"
    >
      {children}
    </div>
  );
}

/** One of several, or one that is on or off. */
export function MenuChoice({
  on,
  one,
  onSelect,
  children,
}: {
  on: boolean;
  /** Only one of the group can be on. */
  one?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role={one ? 'menuitemradio' : 'menuitemcheckbox'}
      aria-checked={on}
      onClick={onSelect}
      className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-[14px] text-ink outline-none hover:bg-hover focus:bg-hover"
    >
      <Check
        size={16}
        strokeWidth={2.25}
        aria-hidden="true"
        className="travel shrink-0 text-green-text"
        style={{ opacity: on ? 1 : 0, transform: on ? 'none' : 'scale(0.4)' }}
      />
      <span dir="auto" className="min-w-0 flex-1 truncate">
        {children}
      </span>
    </button>
  );
}

export function MenuLine() {
  return <div role="separator" className="mx-1 my-1 border-t border-line" />;
}
