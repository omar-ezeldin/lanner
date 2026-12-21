import {
  ArrowUpCircle,
  Bell,
  BellOff,
  Briefcase,
  Filter,
  Gauge,
  HardDrive,
  Moon,
  Search,
  Sun,
  User,
  X,
} from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Avatar } from '@/components/Avatar';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { formatSidebarTime, normalizeSearchText } from '@/lib/format';
import { Pop } from '@/motion/Pop';
import { useLannerStore } from '@/store/useLannerStore';
import type { SearchHit } from '@/transport';

export interface CommandPaletteProps {
  onJumpToMessage?: (chatId: string, messageId: string) => void;
}

interface PaletteActionItem {
  id: string;
  command: string;
  label: string;
  icon: ReactNode;
  run: () => void;
}

export function CommandPalette({ onJumpToMessage }: CommandPaletteProps) {
  const commandPaletteOpen = useLannerStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useLannerStore((s) => s.setCommandPaletteOpen);
  const accounts = useLannerStore((s) => s.accounts);
  const activeAccountId = useLannerStore((s) => s.activeAccountId);
  const switchAccount = useLannerStore((s) => s.switchAccount);
  const chats = useLannerStore((s) => s.chats);
  const activeChatId = useLannerStore((s) => s.activeChatId);
  const selectChat = useLannerStore((s) => s.selectChat);
  const toggleMute = useLannerStore((s) => s.toggleMute);
  const setChatFilter = useLannerStore((s) => s.setChatFilter);
  const theme = useLannerStore((s) => s.theme);
  const toggleTheme = useLannerStore((s) => s.toggleTheme);
  const slowMo = useLannerStore((s) => s.slowMo);
  const toggleSlowMo = useLannerStore((s) => s.toggleSlowMo);
  const setBackupModalOpen = useLannerStore((s) => s.setBackupModalOpen);
  const setUpdateModalOpen = useLannerStore((s) => s.setUpdateModalOpen);
  const searchMessages = useLannerStore((s) => s.searchMessages);

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const searchSeqRef = useRef(0);
  const focusBeforeRef = useRef<Element | null>(null);


  const close = useCallback(() => {
    setCommandPaletteOpen(false);
  }, [setCommandPaletteOpen]);

  // Reset transient state & focus the input in the same frame, so no letter is
  // lost. On closing, the keys go back to where they were at once: the window
  // is still fading out, and a second Enter must not run its action again.
  useLayoutEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setHits([]);
      setSearching(false);
      setSelectedIndex(0);
      searchSeqRef.current += 1;
      focusBeforeRef.current = document.activeElement;
      inputRef.current?.focus();
      return;
    }
    // In the effect, not its cleanup: React restores the focus in between
    const before = focusBeforeRef.current;
    focusBeforeRef.current = null;
    if (!before || document.activeElement !== inputRef.current) return;
    if (before instanceof HTMLElement && before !== document.body && before.isConnected) {
      before.focus();
    } else {
      inputRef.current?.blur();
    }
  }, [commandPaletteOpen]);

  // Global Escape handler with stopPropagation so AppShell doesn't double-close
  useEffect(() => {
    if (!commandPaletteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close, commandPaletteOpen]);

  const trimmedQuery = query.trim();
  const isAccountMode = trimmedQuery.startsWith('@');
  const isSlashMode = trimmedQuery.startsWith('/');
  const normalizedQuery = normalizeSearchText(trimmedQuery);

  // Debounced full-text message search with stale-request sequence guard
  useEffect(() => {
    if (
      !commandPaletteOpen ||
      !trimmedQuery ||
      isAccountMode ||
      isSlashMode
    ) {
      searchSeqRef.current += 1;
      setHits([]);
      setSearching(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    setSearching(true);

    const timer = window.setTimeout(() => {
      void searchMessages(trimmedQuery)
        .then((results) => {
          if (seq === searchSeqRef.current) {
            setHits(results.slice(0, 6));
            setSearching(false);
          }
        })
        .catch(() => {
          if (seq === searchSeqRef.current) {
            setHits([]);
            setSearching(false);
          }
        });
    }, 140);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    commandPaletteOpen,
    isAccountMode,
    isSlashMode,
    searchMessages,
    trimmedQuery,
  ]);

  const activeChat = useMemo(
    () => (activeChatId ? chats.find((c) => c.id === activeChatId) ?? null : null),
    [activeChatId, chats],
  );

  // Matched accounts when typing `@`, `@personal`, `@work`, etc.
  const matchedAccounts = useMemo(() => {
    if (!isAccountMode) return [];
    const term = normalizeSearchText(trimmedQuery.slice(1).trim());
    if (!term) return accounts;
    return accounts.filter((acc) => {
      const hay = normalizeSearchText(
        `${acc.label} ${acc.displayName} ${acc.phoneNumber}`,
      );
      return hay.includes(term);
    });
  }, [accounts, isAccountMode, trimmedQuery]);

  // Fuzzy Arabic + English chat jump
  const matchedChats = useMemo(() => {
    if (isAccountMode || isSlashMode) return [];
    if (!normalizedQuery) return chats.slice(0, 3);
    return chats
      .filter((chat) => {
        const hay = normalizeSearchText(
          `${chat.title} ${chat.subtitle ?? ''} ${chat.lastMessage?.body ?? ''}`,
        );
        return hay.includes(normalizedQuery);
      })
      .slice(0, 5);
  }, [chats, isAccountMode, isSlashMode, normalizedQuery]);

  // Slash commands & default workspace actions
  const matchedActions = useMemo<PaletteActionItem[]>(() => {
    if (isAccountMode) return [];

    const allActions: PaletteActionItem[] = [
      {
        id: 'action-theme',
        command: '/theme',
        label:
          theme === 'obsidian'
            ? 'Switch to light theme'
            : 'Switch to dark theme',
        icon:
          theme === 'obsidian' ? (
            <Sun size={15} strokeWidth={1.65} aria-hidden="true" />
          ) : (
            <Moon size={15} strokeWidth={1.65} aria-hidden="true" />
          ),
        run: () => {
          toggleTheme();
          close();
        },
      },
      {
        id: 'action-backup',
        command: '/backup',
        label: 'Backups',
        icon: <HardDrive size={15} strokeWidth={1.65} aria-hidden="true" />,
        run: () => {
          close();
          setBackupModalOpen(true);
        },
      },
      {
        id: 'action-updates',
        command: '/update',
        label: 'Check for updates',
        icon: <ArrowUpCircle size={15} strokeWidth={1.65} aria-hidden="true" />,
        run: () => {
          close();
          setUpdateModalOpen(true);
        },
      },
      {
        id: 'action-unread',
        command: '/unread',
        label: 'Show unread chats',
        icon: <Filter size={15} strokeWidth={1.65} aria-hidden="true" />,
        run: () => {
          void setChatFilter('unread');
          close();
        },
      },
    ];

    if (activeChatId) {
      allActions.push({
        id: 'action-mute',
        command: '/mute',
        label: activeChat?.isMuted
          ? 'Unmute this chat'
          : 'Mute this chat',
        icon: activeChat?.isMuted ? (
          <Bell size={15} strokeWidth={1.65} aria-hidden="true" />
        ) : (
          <BellOff size={15} strokeWidth={1.65} aria-hidden="true" />
        ),
        run: () => {
          void toggleMute(activeChatId);
          close();
        },
      });
    }

    const explicitlyTypedSlowMo =
      normalizedQuery === '/slowmo' || normalizedQuery.startsWith('/slowmo ');
    const showSlowMo = import.meta.env.DEV || explicitlyTypedSlowMo;

    if (showSlowMo) {
      allActions.push({
        id: 'action-slowmo',
        command: '/slowmo',
        label: slowMo
          ? 'Disable 0.25× motion inspector'
          : 'Enable 0.25× motion inspector',
        icon: <Gauge size={15} strokeWidth={1.65} aria-hidden="true" />,
        run: () => {
          toggleSlowMo();
          close();
        },
      });
    }

    if (!normalizedQuery) {
      // Resting launcher shows clean default actions without silent clipping
      return allActions.filter((a) =>
        import.meta.env.DEV
          ? a.id !== 'action-mute'
          : a.id !== 'action-mute' && a.id !== 'action-slowmo',
      );
    }

    if (isSlashMode) {
      if (normalizedQuery === '/') return allActions;
      return allActions.filter((a) => {
        const hay = normalizeSearchText(`${a.command} ${a.label}`);
        return hay.includes(normalizedQuery);
      });
    }

    return allActions.filter((a) => {
      const hay = normalizeSearchText(`${a.command} ${a.label}`);
      return hay.includes(normalizedQuery);
    });
  }, [
    activeChat?.isMuted,
    activeChatId,
    close,
    isAccountMode,
    isSlashMode,
    normalizedQuery,
    setBackupModalOpen,
    setChatFilter,
    setUpdateModalOpen,
    slowMo,
    theme,
    toggleMute,
    toggleSlowMo,
    toggleTheme,
  ]);

  const flatRunners = useMemo(() => {
    const list: Array<{ id: string; run: () => void }> = [];

    for (const acc of matchedAccounts) {
      list.push({
        id: `palette-account-${acc.id}`,
        run: () => {
          void switchAccount(acc.id);
          close();
        },
      });
    }

    for (const chat of matchedChats) {
      list.push({
        id: `palette-chat-${chat.id}`,
        run: () => {
          void selectChat(chat.id);
          close();
        },
      });
    }

    for (const hit of hits) {
      list.push({
        id: `palette-hit-${hit.messageId}`,
        run: () => {
          void selectChat(hit.chatId).then(() => {
            onJumpToMessage?.(hit.chatId, hit.messageId);
          });
          close();
        },
      });
    }

    for (const action of matchedActions) {
      list.push({
        id: `palette-${action.id}`,
        run: action.run,
      });
    }

    return list;
  }, [
    close,
    hits,
    matchedAccounts,
    matchedActions,
    matchedChats,
    onJumpToMessage,
    selectChat,
    switchAccount,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, flatRunners.length]);

  const activeItemId = flatRunners[selectedIndex]?.id;

  // Keep active keyboard-selected row scrolled into view
  useEffect(() => {
    if (!activeItemId) return;
    const node = itemRefs.current.get(activeItemId);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [activeItemId]);

  // Subtle overflow indicator check
  const updateScrollIndicator = useCallback(() => {
    const el = listRef.current;
    if (!el) {
      setHasMoreBelow(false);
      return;
    }
    setHasMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 6);
  }, []);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    updateScrollIndicator();
  }, [
    commandPaletteOpen,
    hits.length,
    matchedAccounts.length,
    matchedActions.length,
    matchedChats.length,
    updateScrollIndicator,
  ]);

  const registerRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) {
      itemRefs.current.set(id, el);
    } else {
      itemRefs.current.delete(id);
    }
  };

  const hasResults = flatRunners.length > 0;
  let runningIdx = 0;

  return (
    <AnimatePresence>
      {commandPaletteOpen && (
        <Pop
          key="command-palette"
          role="dialog"
          aria-modal="true"
          aria-label="Quick search and commands"
          onClick={close}
          className="fixed inset-0 z-50 flex items-start justify-center overscroll-contain bg-[#0B0B0A]/65 px-4 pt-[10vh]"
        >
          <Pop
            away="translateY(-6px) scale(0.985)"
            onClick={(e) => e.stopPropagation()}
            className="flex w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-surface"
          >
            {/* Search input header */}
            <div className="flex items-center gap-2.5 border-b border-hairline px-4 py-3">
              <Search
                size={16}
                strokeWidth={1.65}
                aria-hidden="true"
                className="shrink-0 text-secondary"
              />
              <input
                ref={inputRef}
                type="search"
                name="command-palette-search"
                autoComplete="off"
                dir="auto"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (flatRunners.length === 0) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSelectedIndex((prev) => (prev + 1) % flatRunners.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSelectedIndex(
                      (prev) =>
                        (prev - 1 + flatRunners.length) % flatRunners.length,
                    );
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    flatRunners[selectedIndex]?.run();
                  }
                }}
                aria-activedescendant={activeItemId}
                aria-controls="command-palette-results"
                placeholder="Search chats, @account, or /command…"
                aria-label="Search conversations, messages, accounts, or commands"
                className="min-w-0 flex-1 bg-transparent text-[14px] text-primary placeholder:text-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={close}
                aria-label="Close quick search"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
              >
                <X size={16} strokeWidth={1.65} aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable results body */}
            <div className="relative">
              <div
                ref={listRef}
                id="command-palette-results"
                role="listbox"
                aria-label="Quick search results"
                onScroll={updateScrollIndicator}
                className="max-h-[min(520px,78vh)] space-y-3 overflow-y-auto overscroll-contain p-2.5"
              >
                {/* Accounts (`@`) */}
                {matchedAccounts.length > 0 && (
                  <div>
                    <p className="px-2.5 pb-1 text-[12px] font-medium text-secondary">
                      Accounts
                    </p>
                    <div className="space-y-0.5">
                      {matchedAccounts.map((acc) => {
                        const idx = runningIdx++;
                        const id = `palette-account-${acc.id}`;
                        const isHighlighted = selectedIndex === idx;
                        const isCurrent = acc.id === activeAccountId;
                        const isWork = acc.label.toLowerCase().includes('work');
                        return (
                          <button
                            key={acc.id}
                            ref={registerRef(id)}
                            id={id}
                            role="option"
                            aria-selected={isHighlighted}
                            type="button"
                            onMouseEnter={() => setSelectedIndex(idx)}
                            onClick={() => {
                              void switchAccount(acc.id);
                              close();
                            }}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                              isHighlighted
                                ? 'bg-surface-hover text-primary'
                                : 'text-primary hover:bg-surface-hover',
                            )}
                          >
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-canvas text-secondary">
                              {isWork ? (
                                <Briefcase
                                  size={15}
                                  strokeWidth={1.65}
                                  aria-hidden="true"
                                />
                              ) : (
                                <User
                                  size={15}
                                  strokeWidth={1.65}
                                  aria-hidden="true"
                                />
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13px] font-medium text-primary">
                                {acc.label}
                              </span>
                              <span
                                dir="ltr"
                                className="block truncate text-[12px] text-secondary tabular-nums"
                              >
                                {acc.displayName} · {acc.phoneNumber}
                              </span>
                            </span>
                            {isCurrent && (
                              <span className="shrink-0 rounded-full bg-accent-soft px-2 py-1 text-[12px] leading-none font-medium text-accent-text">
                                Current
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Conversations */}
                {matchedChats.length > 0 && (
                  <div>
                    <p className="px-2.5 pb-1 text-[12px] font-medium text-secondary">
                      Chats
                    </p>
                    <div className="space-y-0.5">
                      {matchedChats.map((chat) => {
                        const idx = runningIdx++;
                        const id = `palette-chat-${chat.id}`;
                        const isHighlighted = selectedIndex === idx;
                        const chatTitleBidi = getBidiProps(chat.title);
                        return (
                          <button
                            key={chat.id}
                            ref={registerRef(id)}
                            id={id}
                            role="option"
                            aria-selected={isHighlighted}
                            type="button"
                            onMouseEnter={() => setSelectedIndex(idx)}
                            onClick={() => {
                              void selectChat(chat.id);
                              close();
                            }}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                              isHighlighted
                                ? 'bg-surface-hover text-primary'
                                : 'text-primary hover:bg-surface-hover',
                            )}
                          >
                            <Avatar
                              name={chat.title}
                              seed={chat.id}
                              size="xs"
                              isGroup={chat.isGroup}
                              isSelfChat={chat.isSelfChat}
                              surfaceRingClass="ring-surface"
                            />
                            <span
                              className={cn(
                                'min-w-0 flex-1 truncate text-start text-[13px] font-medium text-primary',
                                chatTitleBidi.dir === 'rtl'
                                  ? 'leading-[1.45]'
                                  : 'leading-[1.35]',
                              )}
                            >
                              <bdi
                                dir={chatTitleBidi.dir}
                                lang={chatTitleBidi.lang}
                              >
                                {chat.title}
                              </bdi>
                            </span>
                            <span
                              dir="ltr"
                              className="shrink-0 text-[12px] text-secondary tabular-nums"
                            >
                              {formatSidebarTime(chat.lastActivityAt)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Full-text message search hits */}
                {(hits.length > 0 || searching) && !isAccountMode && !isSlashMode && (
                  <div>
                    <p className="px-2.5 pb-1 text-[12px] font-medium text-secondary">
                      {searching && hits.length === 0
                        ? 'Searching messages…'
                        : 'Messages'}
                    </p>
                    {hits.length > 0 && (
                      <div className="space-y-0.5">
                        {hits.map((hit) => {
                          const idx = runningIdx++;
                          const id = `palette-hit-${hit.messageId}`;
                          const isHighlighted = selectedIndex === idx;
                          const hitTitleBidi = getBidiProps(hit.chatTitle);
                          const snippetBidi = getBidiProps(hit.snippet);
                          return (
                            <button
                              key={hit.messageId}
                              ref={registerRef(id)}
                              id={id}
                              role="option"
                              aria-selected={isHighlighted}
                              type="button"
                              onMouseEnter={() => setSelectedIndex(idx)}
                              onClick={() => {
                                void selectChat(hit.chatId).then(() => {
                                  onJumpToMessage?.(hit.chatId, hit.messageId);
                                });
                                close();
                              }}
                              className={cn(
                                'flex w-full flex-col gap-0.5 rounded-xl px-2.5 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                                isHighlighted
                                  ? 'bg-surface-hover text-primary'
                                  : 'text-primary hover:bg-surface-hover',
                              )}
                            >
                              <div className="flex w-full items-center justify-between gap-2">
                                <span
                                  className={cn(
                                    'truncate text-start text-[12px] font-semibold text-accent-text',
                                    hitTitleBidi.dir === 'rtl'
                                      ? 'leading-[1.45]'
                                      : 'leading-[1.3]',
                                  )}
                                >
                                  <bdi
                                    dir={hitTitleBidi.dir}
                                    lang={hitTitleBidi.lang}
                                  >
                                    {hit.chatTitle}
                                  </bdi>
                                </span>
                                <span
                                  dir="ltr"
                                  className="shrink-0 text-[12px] text-secondary tabular-nums"
                                >
                                  {formatSidebarTime(hit.createdAt)}
                                </span>
                              </div>
                              <span
                                className={cn(
                                  'line-clamp-1 w-full text-start text-[13px] text-secondary',
                                  snippetBidi.dir === 'rtl'
                                    ? 'leading-[1.5]'
                                    : 'leading-[1.4]',
                                )}
                              >
                                <bdi
                                  dir={snippetBidi.dir}
                                  lang={snippetBidi.lang}
                                >
                                  {hit.snippet}
                                </bdi>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Actions / Slash commands */}
                {matchedActions.length > 0 && (
                  <div>
                    <p className="px-2.5 pb-1 text-[12px] font-medium text-secondary">
                      Actions
                    </p>
                    <div className="space-y-0.5">
                      {matchedActions.map((action) => {
                        const idx = runningIdx++;
                        const id = `palette-${action.id}`;
                        const isHighlighted = selectedIndex === idx;
                        return (
                          <button
                            key={action.id}
                            ref={registerRef(id)}
                            id={id}
                            role="option"
                            aria-selected={isHighlighted}
                            type="button"
                            onMouseEnter={() => setSelectedIndex(idx)}
                            onClick={action.run}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1 text-start text-[13px] text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                              isHighlighted
                                ? 'bg-surface-hover'
                                : 'hover:bg-surface-hover',
                            )}
                          >
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center text-secondary">
                              {action.icon}
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              {action.label}
                            </span>
                            <span
                              dir="ltr"
                              className="shrink-0 font-mono text-[12px] text-secondary"
                            >
                              {action.command}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Empty state */}
                {!hasResults && !searching && (
                  <p className="px-4 py-8 text-center text-[13px] text-secondary">
                    No matching chats, accounts, or commands for “{trimmedQuery}”.
                  </p>
                )}
              </div>

              {hasMoreBelow && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-surface to-transparent"
                />
              )}
            </div>

            {/* Compact keyboard hint footer */}
            <div className="flex items-center justify-between border-t border-hairline px-4 py-2 text-[12px] text-secondary">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 leading-none">
                  <kbd className="rounded border border-hairline-strong bg-canvas px-1.5 py-0.5 font-mono text-[12px] leading-none text-primary">
                    ↑↓
                  </kbd>
                  <span>Navigate</span>
                </span>
                <span className="inline-flex items-center gap-1.5 leading-none">
                  <kbd className="rounded border border-hairline-strong bg-canvas px-1.5 py-0.5 font-mono text-[12px] leading-none text-primary">
                    ↵
                  </kbd>
                  <span>Open</span>
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5 leading-none">
                <kbd className="rounded border border-hairline-strong bg-canvas px-1.5 py-0.5 font-mono text-[12px] leading-none text-primary">
                  Esc
                </kbd>
                <span>Close</span>
              </span>
            </div>
          </Pop>
        </Pop>
      )}
    </AnimatePresence>
  );
}
