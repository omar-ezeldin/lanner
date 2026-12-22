import { cn } from '@/lib/cn';

/** The picture of a switch. The row around it is the button. */
export function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative h-6 w-10 shrink-0 rounded-full transition-colors',
        on ? 'bg-green' : 'bg-ink3/50',
      )}
    >
      <span
        className="travel absolute top-1 left-1 h-4 w-4 rounded-full bg-panel"
        style={{ transform: on ? 'translateX(16px)' : 'none' }}
      />
    </span>
  );
}
