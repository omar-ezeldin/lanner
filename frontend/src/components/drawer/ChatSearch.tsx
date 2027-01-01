import { Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Marked } from '@/components/sidebar/SearchResults';
import { Caret } from '@/components/ui/Caret';
import { IconButton } from '@/components/ui/IconButton';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { formatCount, formatSidebarTime } from '@/lib/format';
import { useSlidePresence } from '@/motion/useSlidePresence';
import { useLannerStore } from '@/store/useLannerStore';
import type { SearchHit } from '@/transport';

/** What the engine gives at most. */
const MOST = 200;
/** Arrows held down only move the choice; the chat follows when they rest. */
const REST_MS = 160;

/** Closed by a result in a narrow window, and opened again: the same search. */
let last = { chatId: '', query: '' };

/**
 * Search in the open chat: all results in a list beside it. Typing never moves the
 * chat. It goes to a message when one is chosen, by click, Enter or the arrows.
 */
export function ChatSearch({
  chatId,
  title,
  inPlace,
  onJump,
}: {
  chatId: string;
  title: string;
  /** It comes in with the drawer it lies in. */
  inPlace: boolean;
  onJump: (messageId: string) => void;
}) {
  const { ref, isPresent } = useSlidePresence<HTMLElement>('x', 1, inPlace);
  const searchMessages = useLannerStore((s) => s.searchMessages);
  const [query, setQuery] = useState(() => (last.chatId === chatId ? last.query : ''));
  const [found, setFound] = useState<{ query: string; hits: SearchHit[] } | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const resting = useRef(0);
  const leaving = useRef(false);

  const mark = useCallback(
    (words: string, messageId?: string) =>
      useLannerStore.setState({ found: words.trim() ? { chatId, query: words, messageId } : null }),
    [chatId],
  );

  useEffect(() => inputRef.current?.select(), []);
  useEffect(
    () => () => {
      window.clearTimeout(resting.current);
      // In a narrow window the chosen message is looked at after this is gone
      if (!leaving.current) useLannerStore.setState({ found: null });
    },
    [],
  );

  useEffect(() => {
    last = { chatId, query };
    window.clearTimeout(resting.current);
    setAt(null);
    if (!query.trim()) {
      setFound(null);
      mark('');
      return;
    }
    let stale = false;
    const show = (hits: SearchHit[]) => {
      if (stale) return;
      setFound({ query, hits: [...hits].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)) });
      mark(query);
      listRef.current?.parentElement?.scrollTo({ top: 0 });
    };
    const timer = window.setTimeout(() => {
      searchMessages(query, chatId, MOST).then(show, () => show([]));
    }, 90);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [chatId, mark, query, searchMessages]);

  const hits = found?.hits ?? [];
  const go = (hit: SearchHit | undefined, rest = 0) => {
    if (!hit || !found) return;
    setAt(hit.messageId);
    window.clearTimeout(resting.current);
    const there = () => {
      mark(found.query, hit.messageId);
      onJump(hit.messageId);
    };
    if (rest) resting.current = window.setTimeout(there, rest);
    else there();
  };
  const choose = (hit: SearchHit) => {
    go(hit);
    // There it lies over the chat, and over the message
    if (window.matchMedia('(max-width: 1100px)').matches) {
      leaving.current = true;
      useLannerStore.getState().setRightDrawer(null);
    }
  };
  const step = (by: 1 | -1, rest = 0) => {
    const now = hits.findIndex((h) => h.messageId === at);
    const next = hits[now === -1 ? 0 : Math.min(hits.length - 1, Math.max(0, now + by))];
    go(next, rest);
    if (next) listRef.current?.querySelector(`[data-hit="${CSS.escape(next.messageId)}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const close = () => {
    useLannerStore.getState().setRightDrawer(null);
    focusMessageBox();
  };

  return (
    <section ref={ref} inert={!isPresent} aria-label="Search in this chat" className="absolute inset-0 z-20 flex flex-col bg-panel">
      <header className="flex h-[60px] shrink-0 items-center gap-1 px-2.5">
        <IconButton label="Close the search (Esc)" onClick={close}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <h2 className="flex-1 text-[15px] font-semibold">Search in this chat</h2>
      </header>
      <div className="relative mx-3 flex h-10 shrink-0 items-center rounded-xl bg-raised ps-3 pe-1 focus-within:outline-2 focus-within:-outline-offset-1 focus-within:outline-green-text">
        <Search size={18} strokeWidth={1.75} aria-hidden="true" className="text-ink2" />
        <input
          ref={inputRef}
          id="lanner-chat-search"
          type="search"
          dir="auto"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              step(e.key === 'ArrowDown' ? 1 : -1, REST_MS);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            }
          }}
          aria-label="Search in this chat"
          placeholder="A word or a name"
          className="ms-2.5 min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink3"
        />
        <Caret />
        {query && (
          <IconButton
            label="Clear search"
            size={32}
            onClick={() => {
              setQuery('');
              inputRef.current?.focus({ preventScroll: true });
            }}
          >
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      <p role="status" className="h-8 shrink-0 px-5 pt-2.5 text-[12px] text-ink2 tabular-nums">
        {found && hits.length > 0 && (hits.length >= MOST ? `The newest ${MOST} messages` : hits.length === 1 ? '1 message' : `${formatCount(hits.length)} messages`)}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
        {found && hits.length === 0 && (
          <p className="own-ink px-3 pt-8 text-center text-[14px] text-ink2">
            Nothing found for “<bdi>{found.query.trim()}</bdi>”
          </p>
        )}
        <ul ref={listRef}>
          {hits.map((hit) => {
            const dir = getBidiProps(hit.snippet);
            const here = hit.messageId === at;
            return (
              <li key={hit.messageId} className="[contain-intrinsic-size:auto_64px] [content-visibility:auto]">
                <button
                  type="button"
                  data-hit={hit.messageId}
                  aria-current={here || undefined}
                  onClick={() => choose(hit)}
                  className={cn('focus-ring-in block w-full rounded-xl px-3 py-2 text-start', here ? 'bg-active' : 'hover:bg-hover')}
                >
                  <span className="flex items-baseline gap-2">
                    <bdi className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold text-ink">
                      {hit.fromMe ? 'You' : hit.senderName || title}
                    </bdi>
                    <time className="text-[12px] text-ink3 tabular-nums">{formatSidebarTime(hit.createdAt)}</time>
                  </span>
                  <bdi dir={dir.dir} lang={dir.lang} className="line-clamp-2 text-left text-[14px] leading-5 text-ink2 rtl:text-right">
                    <Marked text={hit.snippet} query={found!.query} />
                  </bdi>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
