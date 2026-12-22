import { AnimatePresence, motion } from 'motion/react';
import { formatCount } from '@/lib/format';
import { cn } from '@/lib/cn';
import { EXIT, SPRING_BOUNCE, scaleTransitionForSlowMo } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

/** Unread messages. Pops in with the first and shrinks away once they are read. */
export function Count({
  value,
  marked = false,
  quiet = false,
}: {
  value: number;
  /** Marked as unread by hand: a dot without a number. */
  marked?: boolean;
  quiet?: boolean;
}) {
  const slowMo = useLannerStore((s) => s.slowMo);
  return (
    <AnimatePresence initial={false}>
      {(value > 0 || marked) && (
        <motion.span
          key="count"
          initial={{ opacity: 0, scale: 0.3 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.3, transition: scaleTransitionForSlowMo(EXIT, slowMo) }}
          transition={scaleTransitionForSlowMo(SPRING_BOUNCE, slowMo)}
          className={cn(
            'inline-flex items-center justify-center rounded-full text-[12px] leading-none font-semibold tabular-nums',
            value > 0 ? 'h-5 min-w-5 px-1.5' : 'm-1 h-3 w-3',
            quiet ? 'bg-ink3 text-panel' : 'bg-green text-green-ink',
          )}
        >
          {value > 0 && formatCount(value)}
          <span className="sr-only"> unread</span>
        </motion.span>
      )}
    </AnimatePresence>
  );
}
