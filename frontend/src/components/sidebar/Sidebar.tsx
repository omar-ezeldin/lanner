import { ArrowLeft, Search, SquarePen, X } from 'lucide-react';
import { StartBar, StartWords } from '@/components/ui/StartBar';
import { AnimatePresence } from 'motion/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ListPage } from '@/components/rail/Rail';
import { Connection } from '@/components/sidebar/Connection';
import { ROW_STEP } from '@/components/sidebar/ChatRow';
import { ChatList } from '@/components/sidebar/ChatList';
import { ChannelsPage } from '@/components/channels/ChannelsPage';
import { NewGroup } from '@/components/groups/NewGroup';
import { NewChat } from '@/components/sidebar/NewChat';
import { Page } from '@/components/sidebar/Page';
import { SearchResults } from '@/components/sidebar/SearchResults';
import { StatusPage } from '@/components/status/StatusPage';
import { Settings } from '@/components/sidebar/Settings';
import { Caret } from '@/components/ui/Caret';
import { IconButton } from '@/components/ui/IconButton';
import { Swap } from '@/components/ui/Swap';
import { cn } from '@/lib/cn';
import { groupsCommunities } from '@/lib/communities';
import { focusMessageBox } from '@/lib/focus';
import { Pop } from '@/motion/Pop';
import { useSlidePresence } from '@/motion/useSlidePresence';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatFilter } from '@/transport';

interface Filter {
  id: ChatFilter;
  label: string;
  empty: string;
}

const FILTERS: Filter[] = [
  { id: 'all', label: 'All', empty: 'No chats yet' },
  { id: 'unread', label: 'Unread', empty: 'You have read everything' },
  { id: 'groups', label: 'Groups', empty: 'No groups yet' },
];

interface SidebarProps {
  page: ListPage;
  onPage: (page: ListPage) => void;
  onOpenChat: (chatId: string) => void;
  onOpenMessage: (chatId: string, messageId: string) => void;
}

/** The list pane. Slides in from behind the rail, and back behind it. */
export function Sidebar({ page, onPage, onOpenChat, onOpenMessage }: SidebarProps) {
  const { ref, isPresent } = useSlidePresence<HTMLElement>('x', -1);
  const label = useLannerStore(
    (s) => s.accounts.find((a) => a.id === s.activeAccountId)?.label ?? 'Chats',
  );
  const chats = useLannerStore((s) => s.chats);
  const waiting = useLannerStore((s) => !s.chatsKnown && !s.startError && !(s.initialized && s.accounts.length === 0));
  // The phone still hands them over: how far it is stands above
  const starting = useLannerStore((s) => s.starting !== null);
  const syncing = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId)?.syncProgress !== undefined);
  const filter = useLannerStore((s) => s.chatFilter);
  const setChatFilter = useLannerStore((s) => s.setChatFilter);
  const query = useLannerStore((s) => s.chatSearchQuery);
  const setQuery = useLannerStore((s) => s.setChatSearchQuery);
  const searchRef = useRef<HTMLInputElement>(null);
  const searching = query.trim().length > 0;

  // The archive is the same list with another filter
  const wantArchive = page === 'archive';
  useEffect(() => {
    if (wantArchive !== (filter === 'archived')) {
      void setChatFilter(wantArchive ? 'archived' : 'all');
    }
    // Only when the page changes: switching account resets the filter by itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantArchive]);

  // What was on the page keeps showing while it slides away
  const [archived, setArchived] = useState(chats);
  const [listed, setListed] = useState(chats);
  useEffect(() => {
    if (chats.length > 0 ? chats[0]?.isArchived : filter === 'archived') setArchived(chats);
    else if (filter !== 'archived') setListed(chats);
  }, [chats, filter]);
  const shown = filter === 'archived' ? listed : chats;
  const accountId = useLannerStore((s) => s.activeAccountId);
  const tags = useLannerStore((s) => s.chatTags);
  const refreshChatTags = useLannerStore((s) => s.refreshChatTags);
  useEffect(() => {
    void refreshChatTags().catch(() => {});
  }, [accountId, refreshChatTags]);
  // Favorites and labels are there once there is something in them
  const filters = useMemo<Filter[]>(
    () => [
      ...FILTERS,
      ...(tags.favorites ? [{ id: 'favorites' as const, label: 'Favorites', empty: 'No favorites yet' }] : []),
      ...tags.labels.map((label) => ({ id: `label:${label}` as const, label, empty: 'No chats with this label' })),
    ],
    [tags],
  );
  const shownFilter = filters.find((f) => f.id === filter) ?? FILTERS[0]!;

  const open = (chatId: string) => {
    onOpenChat(chatId);
    if (searching) setQuery('');
  };

  return (
    <aside
      ref={ref}
      aria-label="Chats"
      className={cn(
        'relative z-20 flex w-(--list) shrink-0 flex-col overflow-hidden border-e border-line bg-panel max-[760px]:w-auto max-[760px]:flex-1',
        !isPresent && 'absolute inset-y-0 left-[60px]',
      )}
    >
      <header className="flex h-[60px] shrink-0 items-center justify-between ps-4.5 pe-3">
        <h1 className="text-[20px] font-semibold text-ink">{label}</h1>
        <IconButton label="New chat (Alt N)" onClick={() => onPage('new')}>
          <SquarePen size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
      </header>

      <div className="px-3 pb-1">
        <label className="flex h-10 items-center rounded-full bg-raised ps-1 pe-1 focus-within:outline-2 focus-within:outline-green-text">
          <span className="flex w-9 justify-center">
            {searching ? (
              <IconButton
                label="Close search"
                size={32}
                onClick={() => {
                  setQuery('');
                  focusMessageBox();
                }}
              >
                <Swap id="back" turn={-90}>
                  <ArrowLeft size={18} strokeWidth={1.75} aria-hidden="true" />
                </Swap>
              </IconButton>
            ) : (
              <Swap id="search" turn={-90} className="text-ink2">
                <Search size={18} strokeWidth={1.75} aria-hidden="true" />
              </Swap>
            )}
          </span>
          <input
            ref={searchRef}
            id="lanner-search"
            type="search"
            dir="auto"
            value={query}
            aria-label="Search chats and messages"
            placeholder="Search chats and messages"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (query) setQuery('');
                else focusMessageBox();
              } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
                const first = document.querySelector<HTMLElement>('[data-search-results] button');
                if (!first) return;
                e.preventDefault();
                if (e.key === 'Enter') first.click();
                else first.focus();
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink3"
          />
          <Caret />
          <AnimatePresence>
            {query && (
              <Pop key="clear" away="scale(0.5)">
                <IconButton
                  label="Clear search"
                  size={32}
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                >
                  <X size={16} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
              </Pop>
            )}
          </AnimatePresence>
        </label>
      </div>

      <Connection />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <Filters
          filters={filters}
          active={shownFilter.id}
          onPick={(id) => void setChatFilter(id)}
        />
        {shown.length > 0 ? (
          <ChatList chats={shown} label="Chat list" grouped={groupsCommunities(shownFilter.id)} onOpen={open} />
        ) : waiting || (syncing && shownFilter.id === 'all') ? (
          <Waiting bar={starting && waiting} />
        ) : (
          <p className="px-6 pt-14 text-center text-[14px] text-ink2">{shownFilter.empty}</p>
        )}
        <AnimatePresence>
          {searching && (
            <Pop
              key="results"
              away="translateY(10px)"
              className="absolute inset-0 z-10 flex flex-col bg-panel pt-1"
            >
              <SearchResults
                query={query}
                chats={listed}
                onOpenChat={open}
                onOpenMessage={(chatId, messageId) => {
                  onOpenMessage(chatId, messageId);
                }}
              />
            </Pop>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence initial={false}>
        {page === 'archive' && (
          <Page key="archive" title="Archived" onBack={() => onPage('chats')}>
            {archived.length > 0 && archived[0]?.isArchived ? (
              <ChatList chats={archived} label="Archived chats" onOpen={open} />
            ) : (
              <p className="px-6 pt-14 text-center text-[14px] text-ink2">
                Chats you archive wait here until you need them
              </p>
            )}
          </Page>
        )}
        {page === 'status' && (
          <Page key="status" title="Status" onBack={() => onPage('chats')}>
            <StatusPage />
          </Page>
        )}
        {page === 'channels' && (
          <Page key="channels" title="Channels" onBack={() => onPage('chats')}>
            <ChannelsPage />
          </Page>
        )}
        {(page === 'new' || page === 'group') && (
          <Page key="new" title="New chat" onBack={() => onPage('chats')}>
            <NewChat
              onNewGroup={() => onPage('group')}
              onOpenChat={(chatId) => {
                onPage('chats');
                open(chatId);
              }}
            />
          </Page>
        )}
        {page === 'group' && (
          <Page key="group" title="New group" onBack={() => onPage('new')} inside>
            <NewGroup
              onOpenChat={(chatId) => {
                onPage('chats');
                open(chatId);
              }}
            />
          </Page>
        )}
        {page === 'settings' && (
          <Page key="settings" title="Settings" onBack={() => onPage('chats')}>
            <Settings />
          </Page>
        )}
      </AnimatePresence>
    </aside>
  );
}

/** Where the chats will be, if they take longer than a blink. They stand still: nothing here is news. */
function Waiting({ bar }: { bar: boolean }) {
  return (
    <div role="status" className="shapes-in min-h-0 flex-1 overflow-hidden px-4">
      <span className="sr-only">Loading chats</span>
      <div className={cn('mb-1 h-[3px] overflow-hidden rounded-full', bar && 'bg-raised')}>
        {bar && <StartBar />}
      </div>
      {bar && (
        <p aria-hidden="true" className="pb-1 text-[13px] text-ink2">
          <StartWords short />
        </p>
      )}
      {[62, 44, 70, 52, 38, 66, 48, 58, 42].map((width) => (
        <div key={width} className="flex items-center gap-3" style={{ height: ROW_STEP }}>
          <span className="h-11 w-11 shrink-0 rounded-full bg-raised" />
          <span className="flex flex-1 flex-col gap-2.5">
            <span className="h-3 rounded-full bg-raised" style={{ width: `${width}%` }} />
            <span className="h-2.5 rounded-full bg-raised" style={{ width: `${130 - width}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Two layers of the same words: the lit one shows only through a window as big
 * as the chosen filter, and the window travels.
 */
function Filters({
  filters,
  active,
  onPick,
}: {
  filters: Filter[];
  active: ChatFilter;
  onPick: (id: ChatFilter) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const litRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    const chip = row?.querySelector<HTMLElement>(`[data-filter="${CSS.escape(active)}"]`);
    if (!row || !chip || !litRef.current) return;
    const right = row.offsetWidth - chip.offsetLeft - chip.offsetWidth;
    const under = row.offsetHeight - chip.offsetTop - chip.offsetHeight;
    litRef.current.style.clipPath = `inset(${chip.offsetTop}px ${right}px ${under}px ${chip.offsetLeft}px round 16px)`;
  }, [active, filters]);
  const chip = 'block h-8 max-w-full truncate px-3.5 text-[14px] leading-8';
  return (
    <div className="px-3 pt-1.5 pb-2">
      <div ref={rowRef} role="tablist" aria-label="Which chats to show" className="relative flex flex-wrap gap-1.5">
        {filters.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            data-filter={id}
            aria-selected={active === id}
            onClick={() => onPick(id)}
            className={cn(chip, 'press focus-ring rounded-full bg-raised text-ink2 hover:text-ink')}
          >
            {label}
          </button>
        ))}
        <div
          ref={litRef}
          aria-hidden="true"
          className="clip-travel pointer-events-none absolute inset-0 flex flex-wrap content-start gap-1.5 bg-panel"
        >
          {filters.map(({ id, label }) => (
            <span key={id} className={cn(chip, 'rounded-full bg-green-soft text-green-text')}>
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
