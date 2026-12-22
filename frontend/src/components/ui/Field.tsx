import { useEffect, useId } from 'react';
import { Caret } from '@/components/ui/Caret';
import { cn } from '@/lib/cn';

/** A named line or box to write in. How much is left shows near the end. */
export function Field({
  label,
  value,
  onChange,
  max,
  lines = 1,
  first,
  hidden,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  lines?: number;
  /** Has the focus when its window or page opens. */
  first?: boolean;
  /** The name only for screen readers. */
  hidden?: boolean;
  placeholder?: string;
}) {
  const id = useId();
  const left = max - [...value].length;
  // A window sees to it by itself; on a page nobody else would
  useEffect(() => {
    if (first) document.getElementById(id)?.focus({ preventScroll: true });
  }, [first, id]);
  const Box = lines > 1 ? 'textarea' : 'input';
  return (
    <div className="min-w-0">
      <div className={cn('flex justify-between px-1 pb-1 text-[12px]', hidden && 'sr-only')}>
        <label htmlFor={id} className="font-semibold text-ink2">
          {label}
        </label>
      </div>
      <div className="relative flex rounded-xl bg-raised focus-within:outline-2 focus-within:outline-green-text">
        <Box
          id={id}
          dir="auto"
          data-first={first || undefined}
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          rows={lines > 1 ? lines : undefined}
          onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
            if ([...e.target.value].length <= max || e.target.value.length < value.length) onChange(e.target.value);
          }}
          className="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-3.5 py-[11px] text-[15px] leading-[22px] text-ink outline-none placeholder:text-ink3"
        />
        <Caret />
        {left <= Math.max(10, max / 10) && (
          <span className="content-in self-end pe-3 pb-3 text-[12px] text-ink2 tabular-nums" aria-label={`${left} letters left`}>
            {left}
          </span>
        )}
      </div>
    </div>
  );
}
