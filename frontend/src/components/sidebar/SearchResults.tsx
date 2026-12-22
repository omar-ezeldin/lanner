import { useEffect, useMemo, useState } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { getBidiProps } from '@/lib/bidi';
import { formatSidebarTime, normalizeSearchText } from '@/lib/format';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary, SearchHit } from '@/transport';

/** The words that were searched for stand out in the result. */
export function Marked({ text, query }: { text: string; query: string }) {
  const at = text.toLowerCase().indexOf(query.trim().toLowerCase());
  if (at === -1 || !query.trim()) return text;
  const end = at + query.trim().length;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-[3px] bg-green-soft font-semibold text-green-text">{text.slice(at, end)}</mark>
      {text.slice(end)}
    </>
  );
}

interface SearchResultsProps {
  query: string;
  chats: ChatSummary[];
  onOpenChat: (chatId: string) => void;
  onOpenMessage: (chatId: string, messageId: string) => void;
}

/** One search for both: chats by name, and everything that was ever written. */
export function SearchResults({ query, chats, onOpenChat, onOpenMessage }: SearchResultsProps) {
  const searchMessages = useLannerStore((s) => s.searchMessages);
  const [found, setFound] = useState<{ query: string; hits: SearchHit[] } | null>(null);

  useEffect(() => {
    let stale = false;
    const timer = window.setTimeout(() => {
      searchMessages(query)
        .then((hits) => !stale && setFound({ query, hits }))
        .catch(() => !stale && setFound({ query, hits: [] }));
    }, 90);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, searchMessages]);

  const named = useMemo(() => {
    const q = normalizeSearchText(query.trim());
    return chats.filter((c) => normalizeSearchText(`${c.title} ${c.community?.title ?? ''}`).includes(q));
  }, [chats, query]);
  const hits = found?.hits ?? [];
  const done = found?.query === query;

  return (
    <div
      data-search-results
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
        const i = rows.indexOf(document.activeElement as HTMLElement);
        rows[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
      }}
    >
      {named.length > 0 && <Heading>Chats</Heading>}
      {named.map((chat) => (
        <button
          key={chat.id}
          type="button"
          onClick={() => onOpenChat(chat.id)}
          className="focus-ring-in flex h-14 w-full items-center gap-3 rounded-xl px-2.5 text-start hover:bg-hover"
        >
          <Avatar
            name={chat.title}
            seed={chat.id}
            url={chat.avatarUrl}
            isGroup={chat.isGroup}
            isSelfChat={chat.isSelfChat}
            size={40}
          />
          <bdi className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">
            <Marked text={chat.title} query={query} />
          </bdi>
          {chat.community && (
            <bdi className="max-w-[45%] shrink-0 truncate text-[12px] text-ink3">
              <Marked text={chat.community.title} query={query} />
            </bdi>
          )}
          {chat.isArchived && <span className="text-[12px] text-ink3">Archived</span>}
        </button>
      ))}

      {hits.length > 0 && <Heading>Messages</Heading>}
      {hits.map((hit) => {
        const dir = getBidiProps(hit.snippet);
        return (
          <button
            key={hit.messageId}
            type="button"
            onClick={() => onOpenMessage(hit.chatId, hit.messageId)}
            className="focus-ring-in block w-full rounded-xl px-2.5 py-2 text-start hover:bg-hover"
          >
            <span className="flex items-baseline gap-2">
              <bdi className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{hit.chatTitle}</bdi>
              <time className="text-[12px] text-ink3 tabular-nums">{formatSidebarTime(hit.createdAt)}</time>
            </span>
            <bdi
              dir={dir.dir}
              lang={dir.lang}
              className="line-clamp-2 text-left text-[14px] leading-5 text-ink2"
            >
              <Marked text={hit.snippet} query={query} />
            </bdi>
          </button>
        );
      })}

      {done && named.length === 0 && hits.length === 0 && (
        <p className="px-3 pt-10 text-center text-[14px] text-ink2">
          Nothing found for “<bdi>{query.trim()}</bdi>”
        </p>
      )}
    </div>
  );
}

function Heading({ children }: { children: string }) {
  return <h2 className="px-2.5 pt-3 pb-1 text-[12px] font-semibold text-green-text">{children}</h2>;
}
