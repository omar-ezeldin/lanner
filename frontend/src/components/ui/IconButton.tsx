import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '@/lib/cn';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Said by screen readers and shown as the tooltip. */
  label: string;
  size?: number;
  on?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  label,
  size = 40,
  on = false,
  className,
  style,
  ref,
  ...props
}: IconButtonProps) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      style={{ width: size, height: size, ...style }}
      className={cn(
        'press focus-ring-in flex shrink-0 items-center justify-center rounded-full hover:bg-hover disabled:opacity-40',
        on ? 'text-green-text' : 'text-ink2 hover:text-ink',
        className,
      )}
      {...props}
    />
  );
}
