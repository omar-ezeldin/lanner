import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { EXIT, SPRING_SNAPPY, scaleTransitionForSlowMo } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

/** One icon turns into another in the same place, and back the same way. */
export function Swap({
  id,
  children,
  turn = 0,
  className,
}: {
  id: string;
  children: ReactNode;
  turn?: number;
  className?: string;
}) {
  const slowMo = useLannerStore((s) => s.slowMo);
  return (
    <span className={cn('relative inline-grid place-items-center', className)}>
      <AnimatePresence initial={false}>
        <motion.span
          key={id}
          initial={{ opacity: 0, scale: 0.5, rotate: -turn }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          exit={{
            opacity: 0,
            scale: 0.5,
            rotate: turn,
            transition: scaleTransitionForSlowMo(EXIT, slowMo),
          }}
          transition={scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo)}
          className="col-start-1 row-start-1 inline-grid place-items-center"
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
