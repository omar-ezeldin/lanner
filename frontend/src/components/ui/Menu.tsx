import type { LucideIcon } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, type ReactNode, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { usePopPresence } from '@/motion/usePopPresence';

export interface MenuPoint {
  x: number;
  y: number;
  /** Where its lower edge goes when it has to open upwards: over what it was opened from, not on it. */
  over?: number;
  /** Opened with the keyboard: the first item takes the focus. */
  byKey?: boolean;
  /** Hangs above the point, even with room under it. */
  up?: boolean;
}

/** Where a menu opened from a button hangs: under it, or over it without room there, from the side it is near. */
export function pointBelow(el: Element, byKey = false): MenuPoint {
  const box = el.getBoundingClientRect();
  const right = box.left + box.width / 2 > window.innerWidth / 2;
  return { x: right ? box.right : box.left, y: box.bottom + 4, over: box.top - 4, byKey };
}

interface MenuProps {
  at: MenuPoint | null;
  label: string;
  onClose: () => void;
  children: ReactNode;
}

/** Grows out of the point it was opened from, and shrinks back into it. */
export function Menu({ at, ...props }: MenuProps) {
  return createPortal(
    <AnimatePresence>
      {at && <MenuBody key={`${at.x}:${at.y}`} at={at} {...props} />}
    </AnimatePresence>,
    document.body,
  );
}

function MenuBody({ at, label, onClose, children }: MenuProps & { at: MenuPoint }) {
  const { ref, isPresent } = usePopPresence<HTMLDivElement>('scale(0.86)');
  const cameFrom = useRef<Element | null>(null);

  // Before the first paint, and again when it grows (all the emoji) or the window changes: keep it inside
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      el.style.maxHeight = '';
      const most = window.innerHeight - 16;
      const { offsetWidth: w, offsetHeight: whole } = el;
      const h = Math.min(whole, most);
      // Only then: a menu beside this one would be cut off too
      el.style.maxHeight = whole > most ? `${most}px` : '';
      el.style.overflowY = whole > most ? 'auto' : '';
      const fitsRight = at.x + w + 8 <= window.innerWidth;
      const x = Math.max(8, Math.min(fitsRight ? at.x : at.x - w, window.innerWidth - w - 8));
      const over = at.over ?? at.y;
      const under = Math.max(8, Math.min(at.y, window.innerHeight - h - 8));
      const above = Math.max(8, Math.min(over - h, window.innerHeight - h - 8));
      // Under it, or the side it has to be pushed back from the least
      const down = !at.up && Math.abs(at.y - under) <= Math.abs(above - (over - h));
      const from = down ? at.y : over;
      const y = down ? under : above;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.transformOrigin = `${at.x - x}px ${from - y}px`;
    };
    place();
    window.addEventListener('resize', place);
    const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    size?.observe(el);
    return () => {
      window.removeEventListener('resize', place);
      size?.disconnect();
    };
  }, [at, ref]);

  useEffect(() => {
    cameFrom.current = document.activeElement;
    const el = ref.current;
    if (at.byKey) el?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    else el?.focus();
    return () => {
      // Only if nothing else has taken the focus since
      const now = document.activeElement;
      if (now && now !== document.body && !el?.contains(now)) return;
      if (cameFrom.current instanceof HTMLElement && cameFrom.current.isConnected) {
        cameFrom.current.focus({ preventScroll: true });
      } else {
        // What it was opened from is gone, an archived chat for one
        focusMessageBox();
      }
    };
  }, [at, ref]);

  useEffect(() => {
    if (!isPresent) return;
    /** Another menu was opened from this one, and has the keys and the pointer. */
    const covered = () =>
      [...document.querySelectorAll('[role="menu"]')]
        .filter((m) => !m.parentElement?.closest('[role="menu"]'))
        .at(-1) !== ref.current;
    const onKeyDown = (e: KeyboardEvent) => {
      if (covered()) return;
      const focused = document.activeElement as HTMLElement | null;
      const sub = focused?.closest('[role="menu"]');
      const inSub = sub && sub !== ref.current && ref.current?.contains(sub);
      const level = inSub ? sub : ref.current;
      // Back out of a menu beside this one, and into it
      if (inSub && (e.key === 'Escape' || e.key === 'ArrowLeft')) {
        const trigger = sub.previousElementSibling as HTMLElement | null;
        e.preventDefault();
        e.stopPropagation();
        trigger?.focus();
        trigger?.click();
        return;
      }
      if (e.key === 'ArrowRight' && focused?.getAttribute('aria-haspopup') === 'menu') {
        e.preventDefault();
        e.stopPropagation();
        if (focused.getAttribute('aria-expanded') === 'true') {
          focused.nextElementSibling?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
        } else focused.click();
        return;
      }
      const items = [
        ...(level?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []),
      ].filter((item) => !item.closest('[inert]') && item.closest('[role="menu"]') === level);
      const i = items.indexOf(document.activeElement as HTMLElement);
      // In a field of emoji up and down go by lines
      const cols = Number(focused?.closest<HTMLElement>('[data-cols]')?.dataset.cols ?? 1);
      const field = e.target instanceof HTMLInputElement ? e.target : null;
      let next = -1;
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (field) {
        // In a search field the keys are for the text; only down goes on into the list
        if (e.key !== 'ArrowDown') return;
        next = items.findIndex((item) => field.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
      } else if (e.key === 'ArrowDown') next = cols > 1 ? Math.min(i + cols, items.length - 1) : (i + 1) % items.length;
      else if (e.key === 'ArrowUp') next = cols > 1 ? Math.max(i - cols, 0) : (i <= 0 ? items.length : i) - 1;
      else if (cols > 1 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) next = Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = items.length - 1;
      else return;
      e.preventDefault();
      e.stopPropagation();
      items[next]?.focus();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!covered() && !ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onClose);
    };
  }, [isPresent, onClose, ref]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[70] min-w-[196px] rounded-xl bg-raised p-1.5 shadow-(--c-shadow) outline-none"
    >
      {children}
    </div>
  );
}

interface MenuItemProps {
  icon: LucideIcon;
  children: ReactNode;
  danger?: boolean;
  onSelect: () => void;
}

export function MenuItem({ icon: Icon, children, danger, onSelect }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onSelect}
      className={cn(
        'flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-start text-[14px] outline-none hover:bg-hover focus:bg-hover',
        danger ? 'text-danger' : 'text-ink',
      )}
    >
      <Icon size={17} strokeWidth={1.75} aria-hidden="true" className={danger ? '' : 'text-ink2'} />
      <span className="flex-1">{children}</span>
    </button>
  );
}

/** Nobody reads a question between the two clicks of a double click. */
const TOO_FAST_MS = 450;

/** For what can't be taken back: the first press asks in the same place, the second one does it. */
export function MenuItemTwice({ icon: Icon, children, ask, onSelect }: Omit<MenuItemProps, 'danger'> & { ask: string }) {
  const [asked, setAsked] = useState(0);
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        if (!asked) setAsked(performance.now());
        else if (performance.now() - asked > TOO_FAST_MS) onSelect();
      }}
      // Held down, Enter would answer its own question
      onKeyDown={(e) => {
        if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
      }}
      className={cn(
        'relative flex h-9 w-full items-center gap-3 overflow-hidden rounded-lg px-2.5 text-start text-[14px] text-danger outline-none',
        !asked && 'hover:bg-hover focus:bg-hover',
      )}
    >
      <span
        aria-hidden="true"
        className="travel absolute inset-0 origin-left rounded-lg bg-danger"
        style={{ transform: asked ? 'none' : 'scaleX(0)', opacity: asked ? 1 : 0 }}
      />
      <Icon size={17} strokeWidth={1.75} aria-hidden="true" className={cn('relative transition-colors', asked && 'text-bg')} />
      <span aria-live="polite" className={cn('relative flex-1 transition-colors', asked && 'font-semibold text-bg')}>
        {asked ? ask : children}
      </span>
    </button>
  );
}
