import { BadgeCheck } from 'lucide-react';

/** Beside the name of WhatsApp's own chat. Only for `isOfficial`: anybody can call themselves WhatsApp. */
export function Official({ size = 16 }: { size?: number }) {
  return (
    <span title="Official account" className="inline-flex shrink-0 text-green-text">
      <BadgeCheck size={size} strokeWidth={2} role="img" aria-label="Official account" />
    </span>
  );
}
