import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/** A button with a word on it. `main` is the one thing a window is for. */
export function Button({
  main = false,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { main?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        'press focus-ring inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full px-5 text-[14px] font-semibold disabled:opacity-50',
        main ? 'bg-green text-green-ink' : 'bg-raised text-ink hover:bg-hover',
        className,
      )}
      {...props}
    />
  );
}
