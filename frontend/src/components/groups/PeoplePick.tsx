import { Check, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Marked } from '@/components/sidebar/SearchResults';
import { Avatar } from '@/components/ui/Avatar';
import { Caret } from '@/components/ui/Caret';
import { cn } from '@/lib/cn';
import { normalizeSearchText } from '@/lib/format';
import { useLannerStore } from '@/store/useLannerStore';
import type { Contact } from '@/transport';

/** People to choose from, the chosen ones above the search. */
export function PeoplePick({
  chosen,
  onChange,
  without = [],
  first,
  className,
}: {
  chosen: Contact[];
  onChange: (chosen: Contact[]) => void;
  /** Those who are in already: shown, but not to choose. */
  without?: string[];
  first?: boolean;
  className?: string;
}) {
  const listContacts = useLannerStore((s) => s.listContacts);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let gone = false;
    listContacts().then(
      (all) => !gone && setContacts(all),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [listContacts]);

  const words = normalizeSearchText(query.trim());
  const digits = query.replace(/\D/g, '');
  const shown = (contacts ?? []).filter(
    (c) => normalizeSearchText(c.displayName).includes(words) || (digits.length > 2 && c.phoneNumber.replace(/\D/g, '').includes(digits)),
  );
  const toggle = (c: Contact) => onChange(chosen.some((x) => x.id === c.id) ? chosen.filter((x) => x.id !== c.id) : [...chosen, c]);

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      {chosen.length > 0 && (
        <ul aria-label="Chosen" className="flex max-h-[84px] shrink-0 flex-wrap gap-1.5 overflow-y-auto px-1 pb-2">
          {chosen.map((c) => (
            <li key={c.id} className="content-in">
              <button
                type="button"
                onClick={() => toggle(c)}
                aria-label={`Take ${c.displayName} out`}
                className="press focus-ring-in flex h-9 max-w-[180px] items-center gap-2 rounded-full bg-raised ps-1 pe-2.5 text-[14px] text-ink hover:bg-hover"
              >
                <Avatar name={c.displayName} seed={c.id} url={c.avatarUrl} size={28} />
                <bdi className="truncate">{c.displayName}</bdi>
                <X size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-ink2" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative shrink-0">
        <Search size={17} strokeWidth={1.75} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink2" />
        <input
          ref={box}
          data-first={first || undefined}
          dir="auto"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const hit = shown.find((c) => !without.includes(c.id));
            if (e.key === 'Enter') {
              e.preventDefault();
              if (words && hit) {
                if (!chosen.some((c) => c.id === hit.id)) toggle(hit);
                setQuery('');
              }
            } else if (e.key === 'Backspace' && !query && chosen.length > 0) onChange(chosen.slice(0, -1));
          }}
          aria-label="Search people"
          placeholder="Search people"
          autoComplete="off"
          spellCheck={false}
          className="focus-ring-in h-10 w-full rounded-full bg-raised ps-10 pe-4 text-[14px] text-ink placeholder:text-ink3"
        />
        <Caret />
      </div>
      <div role="group" aria-label="People" className="mt-2 min-h-24 flex-1 overflow-y-auto overscroll-contain">
        {shown.map((c) => {
          const there = without.includes(c.id);
          const on = there || chosen.some((x) => x.id === c.id);
          return (
            <button
              key={c.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={there}
              onClick={() => toggle(c)}
              className="focus-ring-in flex h-14 w-full items-center gap-3 rounded-xl px-2 text-start hover:bg-hover disabled:opacity-55 disabled:hover:bg-transparent"
            >
              <Avatar name={c.displayName} seed={c.id} url={c.avatarUrl} size={40} />
              <span className="min-w-0 flex-1">
                <bdi className="block truncate text-left text-[15px] text-ink">
                  <Marked text={c.displayName} query={query} />
                </bdi>
                {there && <span className="block text-[12px] text-ink2">In the group</span>}
              </span>
              <span aria-hidden="true" className={cn('flex h-5 w-5 items-center justify-center rounded-full border-2', on ? 'border-green' : 'border-ink3')}>
                <span
                  className="travel flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-green text-green-ink"
                  style={{ opacity: on ? 1 : 0, transform: on ? 'none' : 'scale(0.4)' }}
                >
                  <Check size={13} strokeWidth={3} />
                </span>
              </span>
            </button>
          );
        })}
        {(failed || (contacts && shown.length === 0)) && (
          <p className="px-4 pt-8 text-center text-[14px] text-ink2">
            {failed ? 'Couldn’t load your contacts. Go back and try again.' : 'Nobody with this name'}
          </p>
        )}
      </div>
    </div>
  );
}
