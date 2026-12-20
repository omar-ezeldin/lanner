import { cn } from '@/lib/cn';

interface LannerMarkProps {
  className?: string;
  size?: number;
}

/**
 * Minimal geometric Lanner falcon-wing / swift-feather brand mark.
 */
export function LannerMark({ className, size = 22 }: LannerMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      {/* Swept primary falcon wing */}
      <path
        d="M4.25 18.75L18.6 4.4C19.2 3.8 20.2 4.22 20.15 5.07L19.45 12.15C19.38 12.88 18.92 13.52 18.25 13.82L7.2 18.75H4.25Z"
        fill="currentColor"
      />
      {/* Secondary inner feather plane in restrained Jade */}
      <path
        d="M5.4 13.6L12.7 6.3C13.15 5.85 13.92 6.17 13.88 6.81L13.5 10.65C13.45 11.15 13.14 11.58 12.68 11.79L5.4 15.05V13.6Z"
        fill="var(--color-accent)"
      />
    </svg>
  );
}
