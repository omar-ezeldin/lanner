import {
  Archive, BellOff, Bell, DownloadCloud, Gauge, HardDriveDownload, ListFilter, Moon, Search, SquarePen, Sun,
} from 'lucide-react';
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Marked } from '@/components/sidebar/SearchResults';
import { Caret } from '@/components/ui/Caret';
import { Avatar } from '@/components/ui/Avatar';
import { Dialog } from '@/components/ui/Dialog';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { formatSidebarTime, normalizeSearchText } from '@/lib/format';
import { useEveryChat } from '@/lib/useEveryChat';
import { useLannerStore } from '@/store/useLannerStore';
import type { SearchHit } from '@/transport';

interface QuickSearchProps {
  onNewChat: () => void;
  onOpenChat: (chatId: string) => void;
  onOpenMessage: (chatId: string, messageId: string) => void;
}

interface Row {
  id: string;
  group: 'Chats' | 'Messages' | 'Accounts' | 'Do';
  icon: ReactNode;
  title: string;
  detail?: string;
  end?: string;
  run: () => void;
}

export function QuickSearch(props: QuickSearchProps) {
  const open = useLannerStore((s) => s.commandPaletteOpen);
  const setOpen = useLannerStore((s) => s.setCommandPaletteOpen);
  const close = useCallback(() => setOpen(false), [setOpen]);
  return (
    <Dialog open={open} onClose={close} title="Quick search" width={560} bare high>
      <Body close={close} {...props} />
    </Dialog>
  );
}

const icon = { size: 20, strokeWidth: 1.75 } as const;

/** Mounted each time it opens, so it always starts empty. */
function Body({ close, onNewChat, onOpenChat, onOpenMessage }: QuickSearchProps & { close: () => void }) {
  const chats = useLannerStore((s) => s.chats);
  const every = useEveryChat(chats);
  const accounts = useLannerStore((s) => s.accounts);
  const activeAccountId = useLannerStore((s) => s.activeAccountId);
  const activeChatId = useLannerStore((s) => s.activeChatId);
  const theme = useLannerStore((s) => s.theme);
  const slowMo = useLannerStore((s) => s.slowMo);
  const searchMessages = useLannerStore((s) => s.searchMessages);

  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; hits: SearchHit[] }>({ query: '', hits: [] });
  const [picked, setPicked] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const typed = query.trim();
  const onlyAccounts = typed.startsWith('@');
  const onlyActions = typed.startsWith('/');
  const words = normalizeSearchText(typed.replace(/^[@/]/, ''));

  useEffect(() => {
    if (!typed || onlyAccounts || onlyActions) {
      setFound({ query: '', hits: [] });
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      searchMessages(typed)
        .then((hits) => !stale && setFound({ query: typed, hits: hits.slice(0, 6) }))
        .catch(() => !stale && setFound({ query: typed, hits: [] }));
    }, 90);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [onlyAccounts, onlyActions, searchMessages, typed]);

  const rows = useMemo<Row[]>(() => {
    const s = useLannerStore.getState();
    const has = (text: string) => normalizeSearchText(text).includes(words);
    const all: Row[] = [];

    if (!onlyAccounts && !onlyActions) {
      const named = words ? every.filter((c) => has(c.title)).slice(0, 5) : chats.slice(0, 5);
      for (const c of named) {
        all.push({
          id: `chat-${c.id}`,
          group: 'Chats',
          icon: (
            <Avatar name={c.title} seed={c.id} url={c.avatarUrl} isGroup={c.isGroup} size={36} />
          ),
          title: c.title,
          end: formatSidebarTime(c.lastActivityAt),
          run: () => onOpenChat(c.id),
        });
      }
      for (const hit of found.hits) {
        const c = chats.find((x) => x.id === hit.chatId);
        all.push({
          id: `message-${hit.messageId}`,
          group: 'Messages',
          icon: (
            <Avatar name={hit.chatTitle} seed={hit.chatId} url={c?.avatarUrl} isGroup={c?.isGroup} size={36} />
          ),
          title: hit.chatTitle,
          detail: hit.snippet,
          end: formatSidebarTime(hit.createdAt),
          run: () => {
            useLannerStore.setState({ found: { chatId: hit.chatId, query: typed, messageId: hit.messageId } });
            onOpenMessage(hit.chatId, hit.messageId);
          },
        });
      }
    }
    if (!onlyActions && typed) {
      for (const a of accounts) {
        if (!has(`${a.label} ${a.displayName} ${a.phoneNumber}`)) continue;
        all.push({
          id: `account-${a.id}`,
          group: 'Accounts',
          icon: <Avatar name={a.label} seed={a.id} url={a.avatarUrl} size={36} />,
          title: a.label,
          detail: a.phoneNumber,
          end: a.id === activeAccountId ? 'Open now' : undefined,
          run: () => void s.switchAccount(a.id),
        });
      }
    }
    if (!onlyAccounts) {
      const chat = chats.find((c) => c.id === activeChatId);
      const actions: Array<[id: string, title: string, icon: ReactNode, run: () => void]> = [
        [
          'theme',
          theme === 'obsidian' ? 'Switch to the light theme' : 'Switch to the dark theme',
          theme === 'obsidian' ? <Sun {...icon} /> : <Moon {...icon} />,
          () => s.toggleTheme(),
        ],
        ['new', 'New chat', <SquarePen {...icon} />, onNewChat],
        ['unread', 'Show unread chats', <ListFilter {...icon} />, () => void s.setChatFilter('unread')],
        ['backup', 'Backups', <HardDriveDownload {...icon} />, () => s.setBackupModalOpen(true)],
        ['update', 'Updates', <DownloadCloud {...icon} />, () => s.setUpdateModalOpen(true)],
      ];
      // More than fits a glance: these come up when they are looked for
      if (typed && chat) {
        actions.push([
          'mute',
          chat.isMuted ? `Unmute ${chat.title}` : `Mute ${chat.title}`,
          chat.isMuted ? <Bell {...icon} /> : <BellOff {...icon} />,
          () => void s.toggleMute(chat.id),
        ]);
        actions.push(['archive', `Archive ${chat.title}`, <Archive {...icon} />, () => void s.toggleArchive(chat.id)]);
      }
      if (typed) {
        actions.push([
          'slowmo',
          slowMo ? 'Turn slow animations off' : 'Turn slow animations on',
          <Gauge {...icon} />,
          s.toggleSlowMo,
        ]);
      }
      for (const [id, title, picture, run] of actions) {
        if (!has(`${id} ${title}`)) continue;
        all.push({ id: `do-${id}`, group: 'Do', icon: picture, title, run });
      }
    }
    return all;
  }, [
    accounts, activeAccountId, activeChatId, chats, every, found, onNewChat, onOpenChat, onOpenMessage,
    onlyAccounts, onlyActions, slowMo, theme, typed, words,
  ]);

  useEffect(() => setPicked(0), [query]);
  const at = Math.min(picked, Math.max(0, rows.length - 1));
  const go = (row: Row | undefined) => {
    if (!row) return;
    close();
    row.run();
  };

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [at, rows]);

  const waiting = typed !== '' && !onlyAccounts && !onlyActions && found.query !== typed;

  return (
    <>
      <div className="relative flex h-14 shrink-0 items-center gap-3 border-b border-line px-5">
        <Search {...icon} aria-hidden="true" className="shrink-0 text-ink2" />
        <input
          data-first
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-controls="quick-search-list"
          aria-activedescendant={rows[at]?.id}
          aria-label="Find a chat, a message or an action"
          placeholder="Find a chat, a message or an action"
          autoComplete="off"
          dir="auto"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (rows.length) setPicked((at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              go(rows[at]);
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink3"
        />
        <Caret />
      </div>
      <div
        ref={listRef}
        id="quick-search-list"
        role="listbox"
        aria-label="Results"
        className="h-[min(440px,60vh)] overflow-y-auto overscroll-contain px-2 pb-2"
      >
        {rows.map((row, i) => (
          <Fragment key={row.id}>
            {row.group !== rows[i - 1]?.group && (
              <p className="px-3 pt-3 pb-1 text-[12px] font-semibold text-green-text">{row.group}</p>
            )}
            <button
              id={row.id}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === at}
              // Not on enter: rows that move under a resting pointer must not take the choice
              onMouseMove={() => i !== at && setPicked(i)}
              onClick={() => go(row)}
              className={cn(
                'flex h-12 w-full items-center gap-3 rounded-xl px-3 text-start',
                i === at && 'bg-active',
              )}
            >
              <span aria-hidden="true" className="flex w-9 shrink-0 justify-center text-ink2">
                {row.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex">
                  <bdi className="truncate text-[14px] font-semibold text-ink">
                    <Marked text={row.title} query={onlyAccounts || onlyActions ? '' : query} />
                  </bdi>
                </span>
                {row.detail && (
                  <span className="flex">
                    <span {...getBidiProps(row.detail)} className="min-w-0 truncate text-[12px] text-ink2">
                      <Marked text={row.detail} query={query} />
                    </span>
                  </span>
                )}
              </span>
              {row.end && <span className="shrink-0 text-[12px] text-ink3 tabular-nums">{row.end}</span>}
            </button>
          </Fragment>
        ))}
        {rows.length === 0 && !waiting && (
          <p className="own-ink px-3 pt-16 text-center text-[14px] text-ink2">
            Nothing found for “<bdi>{typed}</bdi>”
          </p>
        )}
      </div>
    </>
  );
}
