import { AnimatePresence, motion } from 'motion/react';
import { formatCount } from '@/lib/format';
import { cn } from '@/lib/cn';
import { EXIT, SPRING_BOUNCE, scaleTransitionForSlowMo } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

/** Unread messages. Pops in with the first and shrinks away once they are read. */
export function Count({ value, quiet = false }: { value: number; quiet?: boolean }) {
  const slowMo = useLannerStore((s) => s.slowMo);
  return (
    <AnimatePresence initial={false}>
      {value > 0 && (
        <motion.span
          key="count"
          initial={{ opacity: 0, scale: 0.3 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.3, transition: scaleTransitionForSlowMo(EXIT, slowMo) }}
          transition={scaleTransitionForSlowMo(SPRING_BOUNCE, slowMo)}
          className={cn(
            'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[12px] leading-none font-semibold tabular-nums',
            quiet ? 'bg-ink3 text-panel' : 'bg-green text-green-ink',
          )}
        >
          {formatCount(value)}
          <span className="sr-only"> unread</span>
        </motion.span>
      )}
    </AnimatePresence>
  );
}
