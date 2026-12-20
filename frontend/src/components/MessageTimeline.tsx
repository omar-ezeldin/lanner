import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageBubble,
  type ClusterPosition,
} from '@/components/MessageBubble';
import { formatDateSeparator, getDayKey } from '@/lib/format';
import { SPRING_SNAPPY, scaleTransitionForSlowMo } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';
import type { MessageRecord } from '@/transport';

const CLUSTER_WINDOW_MS = 5 * 60 * 1000;

type TimelineRow =
  | {
      type: 'date';
      key: string;
      label: string;
    }
  | {
      type: 'message';
      key: string;
      message: MessageRecord;
      clusterPosition: ClusterPosition;
      topGapPx: number;
    };

function canCluster(prev: MessageRecord | undefined, next: MessageRecord): boolean {
  if (!prev) return false;
  if (prev.kind === 'system' || next.kind === 'system') return false;
  if (prev.fromMe !== next.fromMe) return false;
  if (prev.senderId !== next.senderId) return false;
  if (getDayKey(prev.createdAt) !== getDayKey(next.createdAt)) return false;
  const delta = Date.parse(next.createdAt) - Date.parse(prev.createdAt);
  return delta >= 0 && delta <= CLUSTER_WINDOW_MS;
}

function buildTimelineRows(messages: MessageRecord[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  let prevDayKey = '';

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    const dayKey = getDayKey(msg.createdAt);
    if (dayKey !== prevDayKey) {
      rows.push({
        type: 'date',
        key: `date-${dayKey}`,
        label: formatDateSeparator(msg.createdAt),
      });
      prevDayKey = dayKey;
    }

    const prevMsg = messages[i - 1];
    const nextMsg = messages[i + 1];
    const groupedWithPrev = canCluster(prevMsg, msg);
    const groupedWithNext = nextMsg ? canCluster(msg, nextMsg) : false;

    let clusterPosition: ClusterPosition = 'single';
    if (groupedWithPrev && groupedWithNext) {
      clusterPosition = 'middle';
    } else if (!groupedWithPrev && groupedWithNext) {
      clusterPosition = 'first';
    } else if (groupedWithPrev && !groupedWithNext) {
      clusterPosition = 'last';
    }

    const topGapPx = groupedWithPrev ? 6 : 15;
    rows.push({
      type: 'message',
      key: msg.id,
      message: msg,
      clusterPosition,
      topGapPx,
    });
  }

  return rows;
}

interface MessageTimelineProps {
  chatId: string;
  isGroup: boolean;
  messages: MessageRecord[];
  jumpTarget?: { messageId: string; seq: number } | null;
  topInset?: number;
  bottomInset?: number;
}

export function MessageTimeline({
  chatId,
  isGroup,
  messages,
  jumpTarget,
  topInset = 92,
  bottomInset = 92,
}: MessageTimelineProps) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const prevScrollTopRef = useRef(0);
  const scrollIdleTimerRef = useRef<number | null>(null);
  const programmaticTimerRef = useRef<number | null>(null);
  const freshTimersRef = useRef<Map<string, number>>(new Map());
  const lastChatIdRef = useRef<string | null>(null);
  const prevCountRef = useRef(0);
  const knownIdsRef = useRef<Set<string>>(new Set());

  const [showJumpButton, setShowJumpButton] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [freshIds, setFreshIds] = useState<Set<string>>(() => new Set());
  const [stickyDateLabel, setStickyDateLabel] = useState<string | null>(null);
  const [isScrolling, setIsScrolling] = useState(false);

  useEffect(() => {
    const timers = freshTimersRef.current;
    return () => {
      if (scrollIdleTimerRef.current !== null) {
        window.clearTimeout(scrollIdleTimerRef.current);
      }
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const clearProgrammaticFlag = useCallback(() => {
    programmaticScrollRef.current = false;
    if (programmaticTimerRef.current !== null) {
      window.clearTimeout(programmaticTimerRef.current);
      programmaticTimerRef.current = null;
    }
  }, []);

  // Listen for native scrollend to release programmaticScrollRef cleanly
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScrollEnd = () => {
      if (programmaticScrollRef.current) {
        clearProgrammaticFlag();
      }
    };
    el.addEventListener('scrollend', onScrollEnd);
    return () => el.removeEventListener('scrollend', onScrollEnd);
  }, [clearProgrammaticFlag]);

  const rows = useMemo(() => buildTimelineRows(messages), [messages]);

  const messagesById = useMemo(() => {
    const map = new Map<string, MessageRecord>();
    for (const msg of messages) {
      map.set(msg.id, msg);
    }
    return map;
  }, [messages]);

  const measureElement = useCallback(
    (
      el: Element,
      entry: ResizeObserverEntry | undefined,
    ) => {
      const blockSize =
        entry?.borderBoxSize?.[0]?.blockSize ??
        el.getBoundingClientRect().height;
      return Math.ceil(blockSize);
    },
    [],
  );

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => rows[index]?.key ?? index,
    measureElement,
    estimateSize: (index) => {
      const row = rows[index];
      if (!row) return 68;
      if (row.type === 'date') return 46;
      const msg = row.message;
      if (msg.media?.kind === 'image') return 296;
      if (msg.poll) return 224;
      if (msg.voiceNote) return 104;
      if (msg.replyToMessageId) return 118;
      return 68;
    },
    paddingStart: topInset,
    paddingEnd: bottomInset,
    overscan: 10,
    useFlushSync: false,
    initialRect: { width: 820, height: 640 },
  });

  const totalSize = virtualizer.getTotalSize();

  const updateStickyDate = useCallback(
    (currentTop: number) => {
      const vItems = virtualizer.getVirtualItems();
      if (rows.length === 0 || vItems.length === 0) {
        setStickyDateLabel((prev) => (prev === null ? prev : null));
        return;
      }
      const headerBottom = currentTop + Math.max(72, topInset - 8);
      const firstVisible =
        vItems.find((item) => item.end > headerBottom) ?? vItems[0];
      if (!firstVisible) {
        setStickyDateLabel((prev) => (prev === null ? prev : null));
        return;
      }

      let activeDateIdx = -1;
      for (let i = firstVisible.index; i >= 0; i -= 1) {
        if (rows[i]?.type === 'date') {
          activeDateIdx = i;
          break;
        }
      }
      if (activeDateIdx === -1) {
        setStickyDateLabel((prev) => (prev === null ? prev : null));
        return;
      }

      const dateRow = rows[activeDateIdx];
      if (!dateRow || dateRow.type !== 'date') {
        setStickyDateLabel((prev) => (prev === null ? prev : null));
        return;
      }

      const dateVirtual = vItems.find((item) => item.index === activeDateIdx);
      if (dateVirtual && dateVirtual.start >= headerBottom - 16) {
        setStickyDateLabel((prev) => (prev === null ? prev : null));
        return;
      }

      const nextLabel = dateRow.label;
      setStickyDateLabel((prev) => (prev === nextLabel ? prev : nextLabel));
    },
    [rows, topInset, virtualizer],
  );

  const pinScrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    if (el.scrollHeight > el.clientHeight) {
      el.scrollTop = el.scrollHeight;
    }
    prevScrollTopRef.current = el.scrollTop;
    updateStickyDate(el.scrollTop);
    setShowJumpButton(false);
    window.requestAnimationFrame(() => {
      clearProgrammaticFlag();
    });
  }, [clearProgrammaticFlag, updateStickyDate]);

  const scrollToLatest = useCallback(
    (behavior: 'auto' | 'smooth' = 'auto') => {
      if (rows.length === 0) return;
      stickToBottomRef.current = true;
      programmaticScrollRef.current = true;
      setShowJumpButton(false);
      virtualizer.scrollToIndex(rows.length - 1, { align: 'end', behavior });
      if (behavior === 'smooth') {
        // Fallback safety release in browsers where scrollend may not fire
        if (programmaticTimerRef.current !== null) {
          window.clearTimeout(programmaticTimerRef.current);
        }
        programmaticTimerRef.current = window.setTimeout(() => {
          clearProgrammaticFlag();
        }, 700);
      } else {
        window.requestAnimationFrame(() => {
          clearProgrammaticFlag();
        });
      }
    },
    [clearProgrammaticFlag, rows.length, virtualizer],
  );

  // Keep bottom pinned while measureElement / composer resize grows totalSize
  useEffect(() => {
    if (!stickToBottomRef.current || rows.length === 0) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      if (!stickToBottomRef.current) return;
      pinScrollToBottom();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [totalSize, chatId, rows.length, bottomInset, pinScrollToBottom]);

  const handleEntranceComplete = useCallback((messageId: string) => {
    const existing = freshTimersRef.current.get(messageId);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      freshTimersRef.current.delete(messageId);
    }
    setFreshIds((prev) => {
      if (!prev.has(messageId)) return prev;
      const next = new Set(prev);
      next.delete(messageId);
      return next;
    });
  }, []);

  // Track newly created messages for send-flight entrance animation and prune after settle
  useEffect(() => {
    if (lastChatIdRef.current !== chatId) {
      knownIdsRef.current = new Set(messages.map((m) => m.id));
      for (const timer of freshTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      freshTimersRef.current.clear();
      setFreshIds(new Set());
      return;
    }

    const newlyAdded: string[] = [];
    for (const msg of messages) {
      if (!knownIdsRef.current.has(msg.id)) {
        knownIdsRef.current.add(msg.id);
        newlyAdded.push(msg.id);
      }
    }
    if (newlyAdded.length > 0) {
      setFreshIds((prev) => {
        const next = new Set(prev);
        for (const id of newlyAdded) next.add(id);
        return next;
      });
      for (const id of newlyAdded) {
        const timer = window.setTimeout(() => {
          handleEntranceComplete(id);
        }, 450);
        freshTimersRef.current.set(id, timer);
      }
    }
  }, [chatId, handleEntranceComplete, messages]);

  // Auto-scroll on chat switch and on new outgoing / near-bottom incoming messages
  useEffect(() => {
    if (rows.length === 0) {
      prevCountRef.current = 0;
      return;
    }

    const switchedChat = lastChatIdRef.current !== chatId;
    if (switchedChat) {
      lastChatIdRef.current = chatId;
      prevCountRef.current = messages.length;
      stickToBottomRef.current = true;
      setShowJumpButton(false);
      setIsScrolling(false);
      if (scrollIdleTimerRef.current !== null) {
        window.clearTimeout(scrollIdleTimerRef.current);
        scrollIdleTimerRef.current = null;
      }
      scrollToLatest('auto');
      return;
    }

    if (messages.length > prevCountRef.current) {
      const lastMsg = messages[messages.length - 1];
      prevCountRef.current = messages.length;
      if (lastMsg?.fromMe || stickToBottomRef.current) {
        stickToBottomRef.current = true;
        scrollToLatest('auto');
      }
    } else {
      prevCountRef.current = messages.length;
    }
  }, [chatId, messages, rows.length, scrollToLatest]);

  const jumpToMessage = useCallback(
    (messageId: string) => {
      const idx = rows.findIndex(
        (r) => r.type === 'message' && r.message.id === messageId,
      );
      if (idx === -1) return;
      stickToBottomRef.current = false;
      virtualizer.scrollToIndex(idx, { align: 'center', behavior: 'smooth' });
      setHighlightedId(messageId);
    },
    [rows, virtualizer],
  );

  useEffect(() => {
    if (!jumpTarget?.messageId) return;
    jumpToMessage(jumpTarget.messageId);
  }, [jumpTarget, jumpToMessage]);

  useEffect(() => {
    if (!highlightedId) return;
    const timer = window.setTimeout(() => setHighlightedId(null), 1800);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const currentTop = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 120;

    updateStickyDate(currentTop);

    if (
      !programmaticScrollRef.current &&
      Math.abs(currentTop - prevScrollTopRef.current) >= 1
    ) {
      setIsScrolling(true);
      if (scrollIdleTimerRef.current !== null) {
        window.clearTimeout(scrollIdleTimerRef.current);
      }
      scrollIdleTimerRef.current = window.setTimeout(() => {
        setIsScrolling(false);
        scrollIdleTimerRef.current = null;
      }, 1100);
    }

    if (nearBottom) {
      stickToBottomRef.current = true;
      setShowJumpButton(false);
      if (programmaticScrollRef.current) {
        clearProgrammaticFlag();
      }
    } else if (
      !programmaticScrollRef.current &&
      currentTop < prevScrollTopRef.current - 2
    ) {
      stickToBottomRef.current = false;
      setShowJumpButton(rows.length > 0);
    } else if (!stickToBottomRef.current) {
      setShowJumpButton(rows.length > 0);
    }

    prevScrollTopRef.current = currentTop;
  }, [clearProgrammaticFlag, rows.length, updateStickyDate]);

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Subtle floating sticky date marker — visible only while actively scrolling */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 z-[25] flex h-7 items-center justify-center"
        style={{ top: `${Math.max(74, topInset - 14)}px` }}
      >
        <AnimatePresence mode="wait">
          {isScrolling && stickyDateLabel && (
            <motion.span
              key={stickyDateLabel}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={snappy}
              className="rounded-full border border-glass-border bg-glass px-3 py-1 font-serif text-[12.5px] italic leading-none tracking-[0.01em] text-secondary shadow-[inset_0_1px_0_var(--color-glass-specular)] backdrop-blur-xl tabular-nums"
            >
              {stickyDateLabel}
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-label="Message history"
        aria-live="polite"
        className="@container min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4"
      >
        {rows.length === 0 ? (
          <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 text-center">
            <p className="text-balance font-serif text-[18px] italic text-secondary">
              Begin the conversation
            </p>
            <p className="mt-1 text-[12.5px] text-muted">
              Messages you send here appear immediately with per-message bidi support.
            </p>
          </div>
        ) : (
          <div
            className="relative mx-auto w-full max-w-[920px]"
            style={{ height: `${totalSize}px` }}
          >
            {virtualItems.map((virtualRow) => {
              const row = rows[virtualRow.index];
              if (!row) return null;

              return (
                <div
                  key={row.key}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  className="absolute top-0 left-0 w-full hover:z-20 focus-within:z-20"
                  style={{
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  {row.type === 'date' ? (
                    <div
                      role="separator"
                      aria-label={row.label}
                      className="flex items-center gap-4 py-4"
                    >
                      <span
                        className="h-px flex-1 bg-hairline"
                        aria-hidden="true"
                      />
                      <span className="shrink-0 font-serif text-[16px] italic leading-none tracking-[0.01em] text-secondary tabular-nums">
                        {row.label}
                      </span>
                      <span
                        className="h-px flex-1 bg-hairline"
                        aria-hidden="true"
                      />
                    </div>
                  ) : (
                    <div style={{ paddingTop: `${row.topGapPx}px` }}>
                      <MessageBubble
                        message={row.message}
                        isGroup={isGroup}
                        clusterPosition={row.clusterPosition}
                        quotedMessage={
                          row.message.replyToMessageId
                            ? messagesById.get(row.message.replyToMessageId) ??
                              null
                            : null
                        }
                        highlighted={highlightedId === row.message.id}
                        animateEntrance={freshIds.has(row.message.id)}
                        onEntranceComplete={handleEntranceComplete}
                        onJumpToMessage={jumpToMessage}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Jump to Latest button — dynamically anchored above ComposerDock */}
      <AnimatePresence>
        {showJumpButton && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 8, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.94 }}
            whileTap={{ scale: 0.94 }}
            transition={snappy}
            onClick={() => scrollToLatest('smooth')}
            aria-label="Jump to latest messages"
            style={{ bottom: `${bottomInset + 8}px` }}
            className="absolute right-6 z-30 inline-flex items-center gap-1.5 rounded-full border border-glass-border bg-glass px-3 py-1.5 text-[12.5px] font-semibold leading-none text-primary shadow-[inset_0_1px_0_var(--color-glass-specular)] backdrop-blur-xl transition-colors hover:border-hairline-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
          >
            <ArrowDown size={14} strokeWidth={1.65} aria-hidden="true" />
            <span className="leading-none">Latest</span>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
