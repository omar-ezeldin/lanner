import {
  Download,
  PanelRight,
  Search,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { formatCount, formatLastSeen, formatSidebarTime } from '@/lib/format';
import {
  SPRING_FLUID,
  SPRING_SNAPPY,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatDetails, ChatSummary, SearchHit } from '@/transport';

interface ChatHeaderProps {
  chat: ChatSummary;
  details?: ChatDetails;
  onJumpToMessage?: (messageId: string) => void;
  onHeightChange?: (height: number) => void;
}

export function ChatHeader({
  chat,
  details,
  onJumpToMessage,
  onHeightChange,
}: ChatHeaderProps) {
  const typing = useLannerStore((s) => s.typingByChat[chat.id] ?? null);
  const rightDrawer = useLannerStore((s) => s.rightDrawer);
  const setRightDrawer = useLannerStore((s) => s.setRightDrawer);
  const searchMessages = useLannerStore((s) => s.searchMessages);
  const slowMo = useLannerStore((s) => s.slowMo);

  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el || !onHeightChange) return;
    const report = (h: number) => onHeightChange(Math.ceil(h));
    report(el.getBoundingClientRect().height);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const h =
        entry.borderBoxSize?.[0]?.blockSize ??
        entry.contentRect.height;
      report(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onHeightChange]);

  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);
  const fluid = scaleTransitionForSlowMo(SPRING_FLUID, slowMo);

  // Reset in-chat search when switching conversations
  useEffect(() => {
    setInChatSearchOpen(false);
    setSearchQuery('');
    setHits([]);
  }, [chat.id]);

  useEffect(() => {
    if (inChatSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [inChatSearchOpen]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!inChatSearchOpen || !trimmed) {
      setHits([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    void searchMessages(trimmed, chat.id)
      .then((res) => {
        if (!cancelled) {
          setHits(res);
          setSearching(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHits([]);
          setSearching(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [chat.id, inChatSearchOpen, searchMessages, searchQuery]);

  const titleBidi = getBidiProps(chat.title);
  const memberCount = details?.participants.length ?? 0;

  let subtitleContent: React.ReactNode;
  if (typing) {
    subtitleContent = (
      <span className="italic text-accent-text">
        {typing.state === 'recording'
          ? typing.participantName
            ? `${typing.participantName} is recording audio…`
            : 'recording audio…'
          : typing.participantName
            ? `${typing.participantName} is typing…`
            : 'typing…'}
      </span>
    );
  } else if (chat.isSelfChat) {
    subtitleContent = <span className="text-secondary">Saved notes &amp; snippets</span>;
  } else if (chat.isGroup) {
    subtitleContent = (
      <span className="text-secondary tabular-nums">
        {memberCount > 0
          ? `${formatCount(memberCount)} members`
          : chat.subtitle || 'Group conversation'}
      </span>
    );
  } else if (chat.presence === 'online') {
    subtitleContent = <span className="text-accent-text">online</span>;
  } else {
    subtitleContent = (
      <span className="text-secondary tabular-nums">
        {formatLastSeen(chat.lastSeenAt)}
      </span>
    );
  }

  const isInfoOrMediaOpen = rightDrawer === 'info' || rightDrawer === 'media';
  const isBackupDrawerOpen = rightDrawer === 'backup';

  return (
    <header
      ref={headerRef}
      className="pointer-events-none absolute top-0 inset-x-0 z-30 flex flex-col items-center gap-2 bg-gradient-to-b from-canvas from-40% via-canvas/95 via-75% to-transparent px-4 pt-3 pb-4"
    >
      <div className="pointer-events-auto flex h-14 w-full max-w-[920px] items-center justify-between gap-3 rounded-2xl border border-glass-border bg-glass px-3 shadow-[inset_0_1px_0_var(--color-glass-specular)] backdrop-blur-xl">
        {/* Left: Avatar + Title + Subtitle */}
        <button
          type="button"
          onClick={() =>
            setRightDrawer(rightDrawer === 'info' ? null : 'info')
          }
          aria-label={`View details for ${chat.title}`}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 pr-2.5 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
        >
          <Avatar
            name={chat.title}
            seed={chat.id}
            size="sm"
            isGroup={chat.isGroup}
            isSelfChat={chat.isSelfChat}
            isOnline={
              !chat.isSelfChat && !chat.isGroup && chat.presence !== 'offline'
            }
            surfaceRingClass="ring-canvas"
          />

          <div className="min-w-0 flex-1 text-left">
            <h2
              className={cn(
                'truncate text-left text-[16px] font-semibold text-primary',
                titleBidi.dir === 'rtl' ? 'leading-[1.45]' : 'leading-[1.2]',
              )}
            >
              <bdi dir={titleBidi.dir} lang={titleBidi.lang}>
                {chat.title}
              </bdi>
            </h2>
            <p className="mt-0.5 truncate text-left text-[12.5px] leading-[1.25]">
              {subtitleContent}
            </p>
          </div>
        </button>

        {/* Right: At most 3 crisp icon buttons */}
        <div className="flex shrink-0 items-center gap-1">
          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            transition={snappy}
            onClick={() => setInChatSearchOpen((prev) => !prev)}
            aria-label="Search messages in this conversation"
            aria-pressed={inChatSearchOpen}
            title="Search in conversation"
            className={cn(
              'flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
              inChatSearchOpen
                ? 'border border-hairline bg-surface text-accent-text'
                : 'text-secondary hover:bg-surface-hover hover:text-primary',
            )}
          >
            <Search size={17} strokeWidth={1.65} aria-hidden="true" />
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            transition={snappy}
            onClick={() =>
              setRightDrawer(isInfoOrMediaOpen ? null : 'info')
            }
            aria-label={
              isInfoOrMediaOpen
                ? 'Close conversation info drawer'
                : 'Open conversation info and media drawer'
            }
            aria-pressed={isInfoOrMediaOpen}
            title="Conversation info & media"
            className={cn(
              'flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
              isInfoOrMediaOpen
                ? 'border border-hairline bg-surface text-accent-text'
                : 'text-secondary hover:bg-surface-hover hover:text-primary',
            )}
          >
            <PanelRight size={17} strokeWidth={1.65} aria-hidden="true" />
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            transition={snappy}
            onClick={() =>
              setRightDrawer(isBackupDrawerOpen ? null : 'backup')
            }
            aria-label={
              isBackupDrawerOpen
                ? 'Close backup and export drawer'
                : 'Open backup and export drawer'
            }
            aria-pressed={isBackupDrawerOpen}
            title="Backup & export"
            className={cn(
              'flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
              isBackupDrawerOpen
                ? 'border border-hairline bg-surface text-accent-text'
                : 'text-secondary hover:bg-surface-hover hover:text-primary',
            )}
          >
            <Download size={17} strokeWidth={1.65} aria-hidden="true" />
          </motion.button>
        </div>
      </div>

      {/* Expandable in-chat search strip */}
      <AnimatePresence>
        {inChatSearchOpen && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.99 }}
            transition={fluid}
            className="pointer-events-auto w-full max-w-[920px] rounded-xl border border-glass-border bg-glass px-3 py-2 shadow-[inset_0_1px_0_var(--color-glass-specular)] backdrop-blur-xl"
          >
            <div className="flex items-center gap-2">
              <Search
                size={15}
                strokeWidth={1.65}
                aria-hidden="true"
                className="shrink-0 text-muted"
              />
              <input
                ref={searchInputRef}
                type="search"
                name="in-chat-search"
                autoComplete="off"
                dir="auto"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                    setInChatSearchOpen(false);
                  }
                }}
                placeholder="Search in this conversation…"
                aria-label="Search messages in this conversation"
                className="min-w-0 flex-1 bg-transparent text-[14px] text-primary placeholder:text-muted focus:outline-none"
              />
              {searchQuery.trim() && (
                <span className="shrink-0 text-[11px] leading-none text-muted tabular-nums">
                  {searching
                    ? 'Searching…'
                    : `${formatCount(hits.length)} ${
                        hits.length === 1 ? 'result' : 'results'
                      }`}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setInChatSearchOpen(false);
                  setSearchQuery('');
                  setHits([]);
                }}
                aria-label="Close in-chat search"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
              >
                <X size={14} strokeWidth={1.65} aria-hidden="true" />
              </button>
            </div>

            {searchQuery.trim() && hits.length > 0 && (
              <div className="mt-2 max-h-44 space-y-0.5 overflow-y-auto overscroll-contain border-t border-hairline pt-1.5">
                {hits.slice(0, 8).map((hit) => (
                  <button
                    key={hit.messageId}
                    type="button"
                    onClick={() => {
                      onJumpToMessage?.(hit.messageId);
                    }}
                    className="flex w-full items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-start transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                  >
                    <span
                      {...getBidiProps(hit.snippet)}
                      className="min-w-0 flex-1 truncate text-[12.5px] text-primary"
                    >
                      {hit.snippet}
                    </span>
                    <span
                      dir="ltr"
                      className="shrink-0 text-[11px] text-muted tabular-nums"
                    >
                      {formatSidebarTime(hit.createdAt)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
