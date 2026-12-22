import { cn } from '@/lib/cn';

/** At the top corner of the first message in a group. */
export function Tail({ fromMe }: { fromMe: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="9"
      height="13"
      viewBox="0 0 9 13"
      className={cn('bubble-tail absolute top-0', fromMe ? 'left-full -ms-px' : 'right-full -me-px -scale-x-100')}
    >
      <path d="M0 0h7.200c1.500 0 2.200 1.700 1.200 2.800L0 12.500Z" fill={fromMe ? 'var(--c-out)' : 'var(--c-in)'} />
    </svg>
  );
}
