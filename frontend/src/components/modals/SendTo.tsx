import { Check, Search } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Marked } from '@/components/sidebar/SearchResults';
import { Avatar } from '@/components/ui/Avatar';
import { Caret } from '@/components/ui/Caret';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/cn';
import { normalizeSearchText } from '@/lib/format';
import { useLannerStore, type Recipient } from '@/store/useLannerStore';

/** As on WhatsApp: a message goes on to five chats at a time. */
const MOST = 5;

interface SendToProps {
  open: boolean;
  title: string;
  /** Chosen from the start: the chat it came from. */
  first?: string | null;
  /** A line of text goes with it. */
  withText?: boolean;
  /** `done` is kept while the window is open (sendToChats): tried again, nobody gets it twice. */
  onSend: (to: Recipient[], text: string, done: Map<string, number>) => Promise<void>;
  onClose: () => void;
}

/** Who gets it. Chats first, then the people there is no chat with yet. */
export function SendTo({ open, ...props }: SendToProps) {
  return createPortal(
    <Dialog open={open} onClose={props.onClose} title={props.title} width={420}>
      <Body {...props} />
    </Dialog>,
    document.body,
  );
}

function Body({ first, withText, onSend }: Omit<SendToProps, 'open'>) {
  const listRecipients = useLannerStore((s) => s.listRecipients);
  const [all, setAll] = useState<Recipient[] | null>(null);
  const [chosen, setChosen] = useState<string[]>(first ? [first] : []);
  const [query, setQuery] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const done = useRef(new Map<string, number>());

  useEffect(() => {
    let gone = false;
    listRecipients().then(
      (list) => {
        if (gone) return;
        // The chat it came from stands on top
        setAll([...list].sort((a, b) => Number(b.id === first) - Number(a.id === first)));
      },
      () => !gone && setFailed('Couldn’t load your chats. Close this and try again.'),
    );
    return () => {
      gone = true;
    };
  }, [first, listRecipients]);

  const words = normalizeSearchText(query.trim());
  const shown = useMemo(
    () => (all ?? []).filter((r) => normalizeSearchText(`${r.title} ${r.community ?? ''}`).includes(words)),
    [all, words],
  );
  const to = chosen.flatMap((id) => all?.find((r) => r.id === id) ?? []);
  const full = chosen.length >= MOST;

  const send = async () => {
    if (to.length === 0 || busy) return;
    setBusy(true);
    setFailed('');
    try {
      await onSend(to, text.trim(), done.current);
    } catch {
      const left = to.filter((r) => done.current.get(r.id) !== Infinity);
      // Out of the choice. Chosen once more, somebody gets it once more
      for (const r of to) if (!left.includes(r)) done.current.delete(r.id);
      setChosen(left.map((r) => r.id));
      setFailed(left.length < to.length ? `Sent to ${to.length - left.length} of ${to.length}. Try again for the rest.` : 'Couldn’t send it. Try again.');
      setBusy(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="relative mx-6 mt-2 mb-2 shrink-0">
        <Search size={17} strokeWidth={1.75} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink2" />
        <input
          data-first
          dir="auto"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || !words) return;
            // Enter in the search chooses the first one found
            e.preventDefault();
            const hit = shown[0];
            if (hit && !chosen.includes(hit.id) && !full) setChosen([...chosen, hit.id]);
            setQuery('');
          }}
          aria-label="Search chats and people"
          placeholder="Search chats and people"
          autoComplete="off"
          spellCheck={false}
          className="focus-ring-in h-10 w-full rounded-full bg-raised ps-10 pe-4 text-[14px] text-ink placeholder:text-ink3"
        />
        <Caret />
      </div>
      <div role="group" aria-label="Chats and people" className="h-[300px] min-h-24 shrink overflow-y-auto overscroll-contain px-3">
        {shown.map((r) => {
          const on = chosen.includes(r.id);
          return (
            <button
              key={r.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={!on && full}
              onClick={() => setChosen(on ? chosen.filter((id) => id !== r.id) : [...chosen, r.id])}
              className="focus-ring-in flex h-14 w-full items-center gap-3 rounded-xl px-3 text-start hover:bg-hover disabled:opacity-45"
            >
              <span aria-hidden="true">
                <Avatar name={r.title} seed={r.id} url={r.avatarUrl} isGroup={r.isGroup} size={40} />
              </span>
              <span className="min-w-0 flex-1">
                <bdi className="block truncate text-left text-[15px] text-ink">
                  <Marked text={r.title} query={query} />
                </bdi>
                {r.id !== first && r.community && <bdi className="block truncate text-left text-[12px] text-ink2">{r.community}</bdi>}
                {r.id === first && <span className="block text-[12px] text-ink2">This chat</span>}
              </span>
              <span
                aria-hidden="true"
                className={cn('flex h-5 w-5 items-center justify-center rounded-full border-2', on ? 'border-green' : 'border-ink3')}
              >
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
        {all && shown.length === 0 && (
          <p dir="auto" className="own-ink pt-14 text-center text-[14px] text-ink2">
            Nobody called “{query.trim()}”
          </p>
        )}
      </div>
      <div className="shrink-0 border-t border-line px-6 pt-3 pb-5">
        {failed && (
          <p role="alert" className="mb-2 text-[14px] text-danger">
            {failed}
          </p>
        )}
        {withText && (
          <div className="relative mb-3">
            <input
              dir="auto"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Add a caption"
              placeholder="Add a caption"
              autoComplete="off"
              className="focus-ring-in h-10 w-full rounded-full bg-raised px-4 text-[14px] text-ink placeholder:text-ink3"
            />
            <Caret />
          </div>
        )}
        <div className="flex items-center gap-3">
          <p aria-live="polite" className="min-w-0 flex-1 truncate text-[14px] text-ink2">
            {to.length === 0 ? 'Nobody chosen yet' : full ? `${MOST} chats, the most at once` : to.map((r, i) => (
              <Fragment key={r.id}>
                {i > 0 && ', '}
                <bdi>{r.title}</bdi>
              </Fragment>
            ))}
          </p>
          <button
            type="submit"
            disabled={to.length === 0 || busy}
            className="press focus-ring h-10 rounded-full bg-green px-6 text-[14px] font-semibold text-green-ink disabled:opacity-45"
          >
            Send
          </button>
        </div>
      </div>
    </form>
  );
}
