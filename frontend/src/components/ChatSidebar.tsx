import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Clock,
  Pin,
  PinOff,
  Search,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { memo, useMemo, useRef } from 'react';
import { Avatar } from '@/components/Avatar';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { QUICK_SEARCH_KEYS } from '@/lib/platform';
import { formatCount, formatSidebarTime, normalizeSearchText } from '@/lib/format';
import {
  SPRING_SNAPPY,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { useListShift } from '@/motion/useListShift';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatFilter, ChatSummary, MessageRecord } from '@/transport';

const PREVIEW_TIME_REGEX = /(\b\d{1,2}:\d{2}\b)/g;

function renderPreviewTextWithLtrTimes(text: string): React.ReactNode {
  const parts = text.split(PREVIEW_TIME_REGEX);
  if (parts.length === 1) {
    return text;
  }
  return parts.map((part, idx) =>
    /^\d{1,2}:\d{2}$/.test(part) ? (
      <bdi
        key={idx}
        dir="ltr"
        style={{ unicodeBidi: 'isolate' }}
        className="tabular-nums"
      >
        {part}
      </bdi>
    ) : (
      part
    ),
  );
}

const PRIMARY_FILTERS: { id: Exclude<ChatFilter, 'archived'>; label: string }[] =
  [
    { id: 'all', label: 'All' },
    { id: 'unread', label: 'Unread' },
    { id: 'groups', label: 'Groups' },
    { id: 'pinned', label: 'Pinned' },
  ];

function getMessagePreviewText(msg: MessageRecord): string {
  if (msg.deleted) {
    return 'Message deleted';
  }
  if (msg.body.trim()) {
    return msg.body;
  }
  switch (msg.kind) {
    case 'image':
      return msg.media?.caption || 'Photo';
    case 'voice':
      return 'Voice note';
    case 'poll':
      return msg.poll?.question ? `Poll: ${msg.poll.question}` : 'Poll';
    case 'document':
      return msg.media?.fileName || 'Document';
    case 'video':
      return 'Video';
    case 'audio':
      return 'Audio';
    default:
      return 'Message';
  }
}

function SidebarDeliveryTick({ status }: { status: MessageRecord['status'] }) {
  switch (status) {
    case 'sending':
      return (
        <Clock
          size={12}
          strokeWidth={1.65}
          aria-hidden="true"
          className="shrink-0 text-muted"
        />
      );
    case 'sent':
      return (
        <Check
          size={13}
          strokeWidth={1.65}
          aria-hidden="true"
          className="shrink-0 text-muted"
        />
      );
    case 'delivered':
      return (
        <CheckCheck
          size={13}
          strokeWidth={1.65}
          aria-hidden="true"
          className="shrink-0 text-muted"
        />
      );
    case 'read':
      return (
        <CheckCheck
          size={13}
          strokeWidth={1.65}
          aria-hidden="true"
          className="shrink-0 text-accent-text"
        />
      );
    default:
      return null;
  }
}

const ROW_HEIGHT = 68;

export function ChatSidebar() {
  const accounts = useLannerStore((s) => s.accounts);
  const activeAccountId = useLannerStore((s) => s.activeAccountId);
  const chats = useLannerStore((s) => s.chats);
  const activeChatId = useLannerStore((s) => s.activeChatId);
  const chatFilter = useLannerStore((s) => s.chatFilter);
  const chatSearchQuery = useLannerStore((s) => s.chatSearchQuery);
  const slowMo = useLannerStore((s) => s.slowMo);

  const setChatFilter = useLannerStore((s) => s.setChatFilter);
  const setChatSearchQuery = useLannerStore((s) => s.setChatSearchQuery);
  const setCommandPaletteOpen = useLannerStore((s) => s.setCommandPaletteOpen);

  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) ?? null,
    [accounts, activeAccountId],
  );

  const visibleChats = useMemo(() => {
    const q = normalizeSearchText(chatSearchQuery.trim());
    if (!q) {
      return chats;
    }
    return chats.filter((chat) => {
      if (normalizeSearchText(chat.title).includes(q)) return true;
      if (chat.subtitle && normalizeSearchText(chat.subtitle).includes(q))
        return true;
      if (
        chat.lastMessage?.body &&
        normalizeSearchText(chat.lastMessage.body).includes(q)
      )
        return true;
      return false;
    });
  }, [chats, chatSearchQuery]);

  const virtualizer = useVirtualizer({
    count: visibleChats.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    useFlushSync: false,
    initialRect: { width: 320, height: 680 },
  });

  const visibleIds = useMemo(() => visibleChats.map((c) => c.id), [visibleChats]);
  useListShift(listRef, visibleIds, ROW_HEIGHT);

  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);
  const headingText = activeAccount?.label ?? 'Lanner';
  const headingBidi = getBidiProps(headingText);

  return (
    <section
      aria-label="Conversations"
      className="flex h-full w-[244px] min-[900px]:w-[284px] xl:w-[320px] shrink-0 flex-col border-r border-hairline bg-sidebar"
    >
      {/* Compact Header */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-2 px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <h1
            {...headingBidi}
            translate={activeAccount ? undefined : 'no'}
            className="truncate text-[16px] font-semibold text-primary"
          >
            {headingText}
          </h1>
          {activeAccount && activeAccount.connectionState !== 'connected' && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[11px] font-normal leading-none text-warning"
              aria-live="polite"
            >
              {activeAccount.connectionState === 'reconnecting'
                ? 'Reconnecting…'
                : 'Connecting…'}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() =>
            void setChatFilter(chatFilter === 'archived' ? 'all' : 'archived')
          }
          aria-label={
            chatFilter === 'archived'
              ? 'Show active conversations'
              : 'Show archived conversations'
          }
          aria-pressed={chatFilter === 'archived'}
          title={
            chatFilter === 'archived'
              ? 'Showing archived chats'
              : 'Archived chats'
          }
          className={cn(
            'flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-lg transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
            chatFilter === 'archived'
              ? 'border border-hairline bg-surface text-accent-text'
              : 'text-secondary hover:bg-surface-hover hover:text-primary',
          )}
        >
          <Archive size={15} strokeWidth={1.65} aria-hidden="true" />
        </button>
      </header>

      {/* Consolidated recessed filter search with embedded ⌘K trigger */}
      <div className="shrink-0 px-3 pb-2.5">
        <div className="relative flex h-9 items-center gap-2 rounded-[10px] border border-transparent bg-canvas/75 px-2.5 transition-colors focus-within:border-hairline-strong focus-within:bg-canvas">
          <Search
            size={14}
            strokeWidth={1.65}
            aria-hidden="true"
            className="shrink-0 text-muted"
          />
          <input
            type="search"
            name="sidebar-chat-search"
            autoComplete="off"
            dir="auto"
            value={chatSearchQuery}
            onChange={(e) => setChatSearchQuery(e.target.value)}
            placeholder="Filter chats…"
            aria-label="Filter conversations"
            className="w-full min-w-0 bg-transparent text-[14px] text-primary placeholder:text-muted focus:outline-none"
          />
          {chatSearchQuery ? (
            <button
              type="button"
              onClick={() => setChatSearchQuery('')}
              aria-label="Clear chat filter"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
            >
              <X size={13} strokeWidth={1.65} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label="Open quick search and command palette"
              title={`Quick search (${QUICK_SEARCH_KEYS})`}
              className={cn(
                'inline-flex h-6 shrink-0 items-center justify-center rounded-md bg-surface px-1.5 font-sans text-[11px] font-normal leading-none text-muted tabular-nums transition-colors',
                'hover:text-primary',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
              )}
            >
              <kbd className="font-sans leading-none">{QUICK_SEARCH_KEYS}</kbd>
            </button>
          )}
        </div>
      </div>

      {/* Filter tabs */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-2.5">
        <div
          role="tablist"
          aria-label="Filter conversations by category"
          onKeyDown={(e) => {
            const currentIdx = PRIMARY_FILTERS.findIndex(
              (t) => t.id === chatFilter,
            );
            const safeIdx = currentIdx === -1 ? 0 : currentIdx;
            let nextIdx: number | null = null;
            if (e.key === 'ArrowRight') {
              nextIdx = (safeIdx + 1) % PRIMARY_FILTERS.length;
            } else if (e.key === 'ArrowLeft') {
              nextIdx =
                (safeIdx - 1 + PRIMARY_FILTERS.length) % PRIMARY_FILTERS.length;
            } else if (e.key === 'Home') {
              nextIdx = 0;
            } else if (e.key === 'End') {
              nextIdx = PRIMARY_FILTERS.length - 1;
            }
            if (nextIdx !== null) {
              e.preventDefault();
              const nextTab = PRIMARY_FILTERS[nextIdx];
              if (nextTab) {
                void setChatFilter(nextTab.id);
                tabRefs.current[nextIdx]?.focus();
              }
            }
          }}
          className="flex flex-1 items-center rounded-[10px] bg-canvas/55 p-0.5"
        >
          {PRIMARY_FILTERS.map((tab, idx) => {
            const isSelected = chatFilter === tab.id;
            const isTabStop =
              isSelected || (chatFilter === 'archived' && idx === 0);
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                tabIndex={isTabStop ? 0 : -1}
                aria-selected={isSelected}
                onClick={() => void setChatFilter(tab.id)}
                className={cn(
                  'relative flex-1 rounded-[8px] px-1.5 py-1.5 text-[12.5px] font-normal transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                  isSelected
                    ? 'font-semibold text-primary'
                    : 'text-secondary hover:text-primary',
                )}
              >
                {isSelected && (
                  <motion.span
                    layoutId="chat-filter-pill"
                    transition={snappy}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-[8px] bg-surface"
                  />
                )}
                <span className="relative z-10 leading-none">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Virtualized conversation rows */}
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pb-3"
      >
        {visibleChats.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center px-6 text-center">
            <p className="text-balance font-serif text-[18px] italic text-secondary">
              No chats found
            </p>
            <p className="mt-1 text-[12.5px] text-muted">
              {chatSearchQuery
                ? `Nothing matches “${chatSearchQuery}”.`
                : 'Nothing here yet.'}
            </p>
            {(chatSearchQuery || chatFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setChatSearchQuery('');
                  if (chatFilter !== 'all') {
                    void setChatFilter('all');
                  }
                }}
                className="mt-3 rounded-lg border border-hairline bg-surface px-3 py-1.5 text-[12.5px] font-semibold text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
              >
                Show all chats
              </button>
            )}
          </div>
        ) : (
          <div
            role="list"
            aria-label="Conversation list"
            className="relative w-full"
            style={{ height: `${virtualizer.getTotalSize()}px` }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const chat = visibleChats[virtualRow.index];
              if (!chat) return null;
              return (
                <ChatRow
                  key={chat.id}
                  chat={chat}
                  top={virtualRow.start}
                  height={virtualRow.size}
                  isActive={chat.id === activeChatId}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

interface ChatRowProps {
  chat: ChatSummary;
  top: number;
  height: number;
  isActive: boolean;
}

// Each row reads its own draft and typing state, so typing re-renders one row
const ChatRow = memo(function ChatRow({
  chat,
  top,
  height,
  isActive,
}: ChatRowProps) {
  const draft =
    useLannerStore((s) => s.composer.draftByChat[chat.id]) ?? chat.draftText;
  // In the open chat the text is in plain sight, and it may be an edit
  const draftShown = !isActive && Boolean(draft?.trim());
  const typing = useLannerStore((s) => s.typingByChat[chat.id] ?? null);
  const selectChat = useLannerStore((s) => s.selectChat);
  const togglePin = useLannerStore((s) => s.togglePin);
  const toggleMute = useLannerStore((s) => s.toggleMute);
  const toggleArchive = useLannerStore((s) => s.toggleArchive);

  const titleBidi = getBidiProps(chat.title);
  const lastMsg = chat.lastMessage;
  const previewText = lastMsg ? getMessagePreviewText(lastMsg) : '';
  const hasGroupSender = Boolean(
    chat.isGroup &&
      lastMsg &&
      !lastMsg.fromMe &&
      lastMsg.senderName &&
      !lastMsg.deleted,
  );
  const combinedPreview = hasGroupSender
    ? `${lastMsg!.senderName}: ${previewText}`
    : previewText;
  const previewBidi = getBidiProps(draftShown ? draft! : previewText);
  const timeLabel = formatSidebarTime(chat.lastActivityAt);
  const rowTooltip = draftShown ? `Draft: ${draft}` : combinedPreview;

  return (
    <div
      role="listitem"
      data-row-id={chat.id}
      className="absolute top-0 left-0 w-full px-1.5"
      style={{
        height: `${height}px`,
        transform: `translateY(${top}px)`,
      }}
    >
      <div className="group relative flex h-full w-full items-center py-0.5">
        <button
          type="button"
          onClick={() => void selectChat(chat.id)}
          aria-current={isActive ? 'true' : undefined}
          className={cn(
            'relative z-10 flex h-full w-full min-w-0 items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-start transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-bright',
            isActive
              ? 'bg-surface-active'
              : 'hover:bg-surface-hover',
          )}
        >
          <Avatar
            name={chat.title}
            seed={chat.id}
            size="md"
            isGroup={chat.isGroup}
            isSelfChat={chat.isSelfChat}
            isOnline={
              !chat.isSelfChat && !chat.isGroup && chat.presence !== 'offline'
            }
            surfaceRingClass={isActive ? 'ring-surface-active' : 'ring-sidebar'}
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={cn(
                  'min-w-0 truncate text-start text-[14px] text-primary',
                  titleBidi.dir === 'rtl' ? 'leading-[1.45]' : 'leading-[1.3]',
                  chat.unreadCount > 0 || isActive
                    ? 'font-semibold'
                    : 'font-normal',
                )}
              >
                <bdi dir={titleBidi.dir} lang={titleBidi.lang}>
                  {chat.title}
                </bdi>
              </span>
              <span
                dir="ltr"
                className={cn(
                  'shrink-0 text-[11px] leading-none tabular-nums',
                  // The badge below already says it's unread
                  chat.unreadCount > 0
                    ? 'font-semibold text-secondary'
                    : 'font-normal text-muted',
                )}
              >
                {timeLabel}
              </span>
            </div>

            <div className="mt-0.5 flex items-center justify-between gap-2 group-hover:[mask-image:linear-gradient(to_right,black_calc(100%-104px),transparent_calc(100%-76px))] group-focus-within:[mask-image:linear-gradient(to_right,black_calc(100%-104px),transparent_calc(100%-76px))]">
              <div
                title={rowTooltip || undefined}
                className="flex min-w-0 flex-1 items-center gap-1 text-[12.5px] text-secondary transition-opacity"
              >
                {typing ? (
                  <span className="truncate italic leading-[1.45] text-accent-text">
                    {typing.state === 'recording'
                      ? typing.participantName
                        ? `${typing.participantName} is recording…`
                        : 'recording audio…'
                      : typing.participantName
                        ? `${typing.participantName} is typing…`
                        : 'typing…'}
                  </span>
                ) : draftShown ? (
                  <span className="flex min-w-0 flex-1 items-baseline gap-1">
                    <span className="shrink-0 font-semibold text-warning">
                      Draft:
                    </span>
                    <span
                      dir={previewBidi.dir}
                      lang={previewBidi.lang}
                      className={cn(
                        'min-w-0 flex-1 truncate text-start text-secondary',
                        previewBidi.dir === 'rtl'
                          ? 'leading-[1.55]'
                          : 'leading-[1.4]',
                      )}
                    >
                      {renderPreviewTextWithLtrTimes(draft!)}
                    </span>
                  </span>
                ) : lastMsg ? (
                  <>
                    {lastMsg.fromMe && !lastMsg.deleted && (
                      <SidebarDeliveryTick status={lastMsg.status} />
                    )}
                    <span
                      dir={previewBidi.dir}
                      lang={previewBidi.lang}
                      className={cn(
                        'min-w-0 flex-1 truncate text-start',
                        previewBidi.dir === 'rtl'
                          ? 'leading-[1.55]'
                          : 'leading-[1.4]',
                        lastMsg.deleted && 'italic text-muted',
                      )}
                    >
                      {hasGroupSender ? (
                        <>
                          <bdi {...getBidiProps(lastMsg.senderName!)}>
                            {lastMsg.senderName}
                          </bdi>
                          {': '}
                          <bdi {...getBidiProps(previewText)}>
                            {renderPreviewTextWithLtrTimes(previewText)}
                          </bdi>
                        </>
                      ) : (
                        renderPreviewTextWithLtrTimes(previewText)
                      )}
                    </span>
                  </>
                ) : (
                  <span className="truncate leading-[1.4] text-muted">
                    No messages yet
                  </span>
                )}
              </div>

              {/* Trailing metadata cluster fades out cleanly on hover/focus */}
              <div className="flex shrink-0 items-center gap-1 transition-opacity duration-150 group-hover:opacity-0 group-focus-within:opacity-0">
                {chat.isMuted && (
                  <span className="inline-flex items-center text-muted">
                    <BellOff size={12} strokeWidth={1.65} aria-hidden="true" />
                    <span className="sr-only">Muted</span>
                  </span>
                )}
                {chat.isPinned && (
                  <span className="inline-flex items-center text-muted">
                    <Pin size={12} strokeWidth={1.65} aria-hidden="true" />
                    <span className="sr-only">Pinned</span>
                  </span>
                )}
                {chat.unreadCount > 0 && (
                  <span
                    className={cn(
                      'inline-flex h-[18px] items-center justify-center rounded-full bg-accent-solid text-[11px] font-semibold leading-none text-[#ffffff] tabular-nums',
                      chat.unreadCount >= 10 ? 'min-w-[18px] px-1.5' : 'w-[18px]',
                    )}
                  >
                    {chat.unreadCount > 99
                      ? '99+'
                      : formatCount(chat.unreadCount)}
                  </span>
                )}
              </div>
            </div>
          </div>
        </button>

        {/* Hover-reveal quick actions anchored cleanly over bottom-right faded metadata slot */}
        <div
          className={cn(
            'pointer-events-none absolute right-2 bottom-2 z-20 flex items-center gap-0.5 rounded-lg bg-transparent p-0.5 opacity-0 transition-opacity duration-150',
            'group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100',
          )}
        >
          <button
            type="button"
            onClick={() => void togglePin(chat.id)}
            aria-label={chat.isPinned ? `Unpin ${chat.title}` : `Pin ${chat.title}`}
            title={chat.isPinned ? 'Unpin chat' : 'Pin chat'}
            className="flex h-6 w-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
          >
            {chat.isPinned ? (
              <PinOff size={13} strokeWidth={1.65} aria-hidden="true" />
            ) : (
              <Pin size={13} strokeWidth={1.65} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void toggleMute(chat.id)}
            aria-label={chat.isMuted ? `Unmute ${chat.title}` : `Mute ${chat.title}`}
            title={chat.isMuted ? 'Unmute chat' : 'Mute chat'}
            className="flex h-6 w-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
          >
            {chat.isMuted ? (
              <Bell size={13} strokeWidth={1.65} aria-hidden="true" />
            ) : (
              <BellOff size={13} strokeWidth={1.65} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void toggleArchive(chat.id)}
            aria-label={
              chat.isArchived
                ? `Unarchive ${chat.title}`
                : `Archive ${chat.title}`
            }
            title={chat.isArchived ? 'Unarchive chat' : 'Archive chat'}
            className="flex h-6 w-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
          >
            {chat.isArchived ? (
              <ArchiveRestore size={13} strokeWidth={1.65} aria-hidden="true" />
            ) : (
              <Archive size={13} strokeWidth={1.65} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
});
