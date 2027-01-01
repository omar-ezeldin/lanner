import { Link2, Phone, Search, Users } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Marked } from '@/components/sidebar/SearchResults';
import { Caret } from '@/components/ui/Caret';
import { Avatar, toneFor } from '@/components/ui/Avatar';
import { getBidiProps } from '@/lib/bidi';
import { normalizeSearchText } from '@/lib/format';
import { inviteCode } from '@/lib/groups';
import { useLannerStore } from '@/store/useLannerStore';
import type { Contact } from '@/transport';

/** Digits, with the signs people put between them. */
const NUMBER = /^\+?[\d\s()-]{7,}$/;

/** Who to write to: a name from the contacts, or any number. */
export function NewChat({ onOpenChat, onNewGroup }: { onOpenChat: (chatId: string) => void; onNewGroup: () => void }) {
  const listContacts = useLannerStore((s) => s.listContacts);
  const startChat = useLannerStore((s) => s.startChat);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    let stale = false;
    listContacts()
      .then((all) => !stale && setContacts(all))
      .catch(() => {
        if (stale) return;
        setContacts([]);
        setFailed('Couldn’t load your contacts. You can still type a number.');
      });
    return () => {
      stale = true;
    };
  }, [listContacts]);

  const typed = query.trim();
  const words = normalizeSearchText(typed);
  const digits = typed.replace(/\D/g, '');
  const found = (contacts ?? []).filter(
    (c) =>
      normalizeSearchText(c.displayName).includes(words) ||
      (digits.length > 2 && c.phoneNumber.replace(/\D/g, '').includes(digits)),
  );
  const isNumber = NUMBER.test(typed);

  const start = async (who: { contactId?: string; phoneNumber?: string }) => {
    setFailed('');
    try {
      const chatId = await startChat(who);
      if (chatId) onOpenChat(chatId);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'That didn’t work. Please try again.');
    }
  };

  return (
    <>
      <div className="px-3 pb-2">
        <label className="relative flex h-10 items-center rounded-full bg-raised px-1 focus-within:outline-2 focus-within:outline-green-text">
          <span className="flex w-9 justify-center text-ink2">
            <Search size={18} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <input
            ref={inputRef}
            type="search"
            dir="auto"
            value={query}
            aria-label="Name or phone number"
            placeholder="Name or phone number"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setFailed('');
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              const first = document.querySelector<HTMLElement>('[data-contacts] button');
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery('');
              } else if (e.key === 'Enter' && typed) {
                e.preventDefault();
                first?.click();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                first?.focus();
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink3"
          />
          <Caret />
        </label>
        {failed && (
          <p role="alert" className="content-in px-3 pt-2 text-[14px] text-danger">
            {failed}
          </p>
        )}
      </div>
      <div
        data-contacts
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
          const next = rows[rows.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)];
          (next ?? (e.key === 'ArrowUp' ? inputRef.current : null))?.focus();
        }}
      >
        {!typed && (
          <>
            <Person picture={<Round icon={Users} />} name="New group" onClick={onNewGroup} />
            <Person picture={<Round icon={Link2} />} name="Join a group with a link" onClick={() => useLannerStore.getState().setJoining('')} />
            {found.length > 0 && <h3 className="px-2.5 pt-4 pb-1 text-[12px] font-semibold text-green-text">Your contacts</h3>}
          </>
        )}
        {inviteCode(typed) && (
          <Person picture={<Round icon={Link2} />} name="Look at this group" detail="From its invite link" onClick={() => useLannerStore.getState().setJoining(typed)} />
        )}
        {found.map((c) => (
          <Person
            key={c.id}
            picture={<Avatar name={c.displayName} seed={c.id} url={c.avatarUrl} size={44} />}
            name={<Marked text={c.displayName} query={query} />}
            detail={c.about ?? c.phoneNumber}
            onClick={() => void start({ contactId: c.id })}
          />
        ))}
        {isNumber && found.length === 0 && (
          <Person
            picture={
              <span
                className="flex h-11 w-11 items-center justify-center rounded-full text-white"
                style={{ backgroundColor: toneFor(digits) }}
              >
                <Phone size={19} strokeWidth={1.75} />
              </span>
            }
            name={<span dir="ltr">{typed}</span>}
            detail="Write to this number"
            onClick={() => void start({ phoneNumber: typed })}
          />
        )}
        {contacts && found.length === 0 && !isNumber && !inviteCode(typed) && (
          <p className="own-ink px-4 pt-12 text-center text-[14px] text-ink2">
            {typed ? (
              <>
                Nobody called “<bdi>{typed}</bdi>”. You can also type a whole phone number.
              </>
            ) : (
              'No contacts yet. Type a phone number to write to it.'
            )}
          </p>
        )}
      </div>
    </>
  );
}

function Person({
  picture,
  name,
  detail,
  onClick,
}: {
  picture: ReactNode;
  name: ReactNode;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="focus-ring-in flex h-16 w-full items-center gap-3 rounded-xl px-2.5 text-start hover:bg-hover"
    >
      <span aria-hidden="true">{picture}</span>
      <span className="min-w-0 flex-1">
        <span className="flex">
          <bdi className="truncate text-[15px] font-semibold text-ink">{name}</bdi>
        </span>
        {detail && (
          <span className="flex">
            <span {...getBidiProps(detail)} className="min-w-0 truncate text-[14px] text-ink2 tabular-nums">
              {detail}
            </span>
          </span>
        )}
      </span>
    </button>
  );
}

const Round = ({ icon: Icon }: { icon: typeof Users }) => (
  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-raised text-green-text">
    <Icon size={20} strokeWidth={1.75} />
  </span>
);
