import { X } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { IconButton } from '@/components/ui/IconButton';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { Pop } from '@/motion/Pop';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** Said by screen readers, and shown as the heading unless `bare`. */
  title: string;
  /** No heading: what is inside brings its own top. */
  bare?: boolean;
  /** Hangs near the top, so a list that grows does not move the box. */
  high?: boolean;
  width: number;
  children: ReactNode;
}

const REACHABLE = 'button:not(:disabled), input:not(:disabled), a[href]';

/**
 * A window over the app. It holds the focus while it is open and gives it back
 * at once when it closes, while the window itself is still fading out.
 */
export function Dialog({ open, onClose, title, bare, high, width, children }: DialogProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<Element | null>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (open) {
      cameFrom.current = document.activeElement;
      const first = box?.querySelector<HTMLElement>('[data-first]') ?? box;
      first?.focus({ preventScroll: true });
      return;
    }
    const before = cameFrom.current;
    cameFrom.current = null;
    if (!before) return;
    const at = document.activeElement;
    // Something else has already taken the focus: leave it there
    if (at && at !== document.body && !box?.contains(at) && !at.closest('[role="dialog"]')) return;
    if (before instanceof HTMLElement && before !== document.body && before.isConnected) {
      before.focus({ preventScroll: true });
    } else {
      focusMessageBox();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !boxRef.current) return;
      const all = [...boxRef.current.querySelectorAll<HTMLElement>(REACHABLE)].filter(
        (el) => el.tabIndex >= 0,
      );
      const first = all[0];
      const last = all[all.length - 1];
      const at = document.activeElement;
      if (e.shiftKey ? at === first || at === boxRef.current : at === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <Pop
          key={title}
          onClick={onClose}
          className={cn(
            'fixed inset-0 z-50 flex justify-center bg-[#060908]/60 p-4',
            high ? 'items-start pt-[10vh]' : 'items-center',
          )}
        >
          <Pop
            away="translateY(12px) scale(0.97)"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: width }}
            className="w-full"
          >
            <div
              ref={boxRef}
              role="dialog"
              aria-modal="true"
              aria-label={title}
              tabIndex={-1}
              className="flex max-h-[80vh] flex-col overflow-hidden rounded-2xl bg-panel shadow-(--c-shadow) outline-none"
            >
              {!bare && (
                <div className="flex shrink-0 items-center justify-between ps-6 pe-3 pt-3">
                  <h2 className="own-ink text-[20px] font-semibold text-ink">{title}</h2>
                  <IconButton label="Close" onClick={onClose}>
                    <X size={20} strokeWidth={1.75} aria-hidden="true" />
                  </IconButton>
                </div>
              )}
              {children}
            </div>
          </Pop>
        </Pop>
      )}
    </AnimatePresence>
  );
}
