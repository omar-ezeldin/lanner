import { X } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { cn } from '@/lib/cn';
import { Pop } from '@/motion/Pop';
import { useLannerStore } from '@/store/useLannerStore';

/** Put away, it is quiet for a day, also when a newer version comes or Lanner starts again. */
const QUIET_MS = 24 * 60 * 60 * 1000;
const KEY = 'lanner.updateQuietUntil';

function quietUntil(): number {
  try {
    const until = Number(localStorage.getItem(KEY)) || 0;
    // A clock that was wrong must not hide it for years
    return until - Date.now() > QUIET_MS ? 0 : until;
  } catch {
    return 0;
  }
}

/** A new version is here and checked. Stays until it is answered, and never takes the focus. */
export function UpdateReady({ className, style }: { className?: string; style?: CSSProperties }) {
  const version = useLannerStore((s) => s.updateState.availableUpdate?.version);
  const phase = useLannerStore((s) => s.updateState.phase);
  const windowOpen = useLannerStore((s) => s.updateModalOpen);
  const [until, setUntil] = useState(quietUntil);
  const ready = version !== undefined && (phase === 'ready' || phase === 'restarting');

  const putAway = useCallback(() => {
    const then = Date.now() + QUIET_MS;
    setUntil(then);
    try {
      localStorage.setItem(KEY, String(then));
    } catch {
      // Then only until Lanner closes
    }
  }, []);
  // The Updates window says the same, so whoever saw it there knows
  useEffect(() => {
    if (windowOpen && ready) putAway();
  }, [windowOpen, ready, putAway]);
  useEffect(() => {
    if (!until) return;
    const id = window.setTimeout(() => setUntil(0), Math.max(0, until - Date.now()));
    return () => window.clearTimeout(id);
  }, [until]);

  const restart = () => {
    const { applyUpdate, setUpdateModalOpen, showNotice } = useLannerStore.getState();
    applyUpdate().catch(() => {
      showNotice('The update didn’t start');
      setUpdateModalOpen(true);
    });
  };

  return (
    <AnimatePresence>
      {ready && !windowOpen && !until && (
        <Pop
          key={version}
          away="translateY(20px) scale(0.97)"
          role="status"
          data-update-ready=""
          style={style}
          className={cn('rounded-2xl border border-line bg-raised p-3.5 text-ink shadow-(--c-shadow)', className)}
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[14px] leading-5 font-semibold">A new Lanner is ready</p>
              <p className="pt-0.5 text-[13px] leading-[18px] text-ink2 tabular-nums">
                Restart to get {version}, or it installs when you close Lanner.
              </p>
            </div>
            <IconButton label="Remind me tomorrow" size={28} className="-mt-1 -me-1.5" onClick={putAway}>
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
          </div>
          <div className="flex flex-wrap items-center gap-1 pt-3">
            <Button main className="h-9 px-4" disabled={phase === 'restarting'} onClick={restart}>
              {phase === 'restarting' ? 'Restarting' : 'Restart now'}
            </Button>
            <Button className="h-9 px-3" onClick={() => useLannerStore.getState().setUpdateModalOpen(true)}>
              What’s new
            </Button>
          </div>
        </Pop>
      )}
    </AnimatePresence>
  );
}
