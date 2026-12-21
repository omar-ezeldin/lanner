import type { HTMLAttributes } from 'react';
import { usePopPresence } from '@/motion/usePopPresence';

interface PopProps extends HTMLAttributes<HTMLDivElement> {
  /** Where it comes from and goes back to, as a CSS transform. */
  away?: string;
}

/** A `div` that pops in and out. Use it inside `<AnimatePresence>`. */
export function Pop({ away, ...props }: PopProps) {
  const { ref } = usePopPresence<HTMLDivElement>(away);
  return <div ref={ref} {...props} />;
}
