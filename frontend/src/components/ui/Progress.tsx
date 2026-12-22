import { cn } from '@/lib/cn';

/** How far something is. Its place is kept while nothing runs, so nothing jumps. */
export function Progress({ value, shown, failed }: { value: number; shown: boolean; failed?: boolean }) {
  return (
    <div className={cn('fade h-1 overflow-hidden rounded-full bg-inset', !shown && 'opacity-0')}>
      <div
        className={cn('travel h-full w-full origin-left rounded-full', failed ? 'bg-danger' : 'bg-green')}
        style={{ transform: `scaleX(${value / 100})` }}
      />
    </div>
  );
}
