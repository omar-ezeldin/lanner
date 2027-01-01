import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import { ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { flushSync } from 'react-dom';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { hasWidePicture } from './LinkCard';
import { Bubble, type ClusterPosition, type GrownFrom } from '@/components/chat/Bubble';
import { useDragSelect } from '@/components/chat/useDragSelect';
import { useFoundWords } from '@/components/chat/useFoundWords';
import { FACE_ROOM } from '@/components/chat/Face';
import { TYPING_BOX, TypingBubble, useTypingNow } from '@/components/chat/TypingBubble';
import { Count } from '@/components/ui/Count';
import { cn } from '@/lib/cn';
import { formatCount, formatDateSeparator, getDayKey } from '@/lib/format';
import { colourGroup, giveColours } from '@/lib/nameColours';
import {
  EXIT,
  SLOW_MO_FACTOR,
  SPRING_SNAPPY,
  playGlide,
  prefersReducedMotion,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { bubbleComes, useLannerStore, type NewFrom } from '@/store/useLannerStore';
import type { MessageRecord } from '@/transport';

const CLUSTER_WINDOW_MS = 5 * 60 * 1000;
/** How long after a wheel, touch, key or press a scroll still counts as the user's */
const USER_SCROLL_WINDOW_MS = 400;
const INITIAL_VIEWPORT_HEIGHT = 640;
const LEAVE_MS = 150;
/** The furthest the list glides, in windows. What is further away is jumped over. */
const GLIDE_WINDOWS = 0.6;
/** After sending or the round button, only the user takes the list away from its end. */
const HOLD_END_MS = 700;
/** What is seen above the line of the new messages: the end of what was read before. */
const ABOVE_LINE = 56;
const isGone = (m: MessageRecord) => Boolean(m.deleted) && m.deletedScope === 'me';
const DAY_CHIP =
  'rounded-lg bg-in px-3 py-1.5 text-[12px] leading-none font-semibold text-ink2 tabular-nums';

type TimelineRow =
  | {
      type: 'date';
      key: string;
      label: string;
    }
  | {
      /** Where the new ones begin */
      type: 'new';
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

function buildTimelineRows(messages: MessageRecord[], line: NewFrom | null): TimelineRow[] {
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
    // The first new one shows who wrote it, whoever is above the line
    const groupedWithPrev = msg.id !== line?.id && canCluster(prevMsg, msg);
    const groupedWithNext = nextMsg && nextMsg.id !== line?.id ? canCluster(msg, nextMsg) : false;
    if (msg.id === line?.id) {
      rows.push({
        type: 'new',
        key: `new-${msg.id}`,
        label: line.count === 1 ? '1 new message' : `${formatCount(line.count)} new messages`,
      });
    }

    let clusterPosition: ClusterPosition = 'single';
    if (groupedWithPrev && groupedWithNext) {
      clusterPosition = 'middle';
    } else if (!groupedWithPrev && groupedWithNext) {
      clusterPosition = 'first';
    } else if (groupedWithPrev && !groupedWithNext) {
      clusterPosition = 'last';
    }

    const topGapPx = groupedWithPrev ? 3 : 12;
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

function lastRow(rows: TimelineRow[], is: (m: MessageRecord) => boolean): number {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]!;
    if (row.type === 'message' && is(row.message)) return i;
  }
  return -1;
}

function estimateRowSize(row: TimelineRow | undefined): number {
  if (!row) return 68;
  if (row.type === 'date') return 50;
  if (row.type === 'new') return 46;
  const msg = row.message;
  if (msg.media?.round) return 274;
  if (msg.media?.kind === 'image' || msg.media?.kind === 'video') return 340;
  if (msg.kind === 'sticker') return 190;
  if (msg.poll) return 224;
  if (msg.voiceNote) return 68;
  if (msg.link) return hasWidePicture(msg.link) ? 310 : 134;
  if (msg.replyToMessageId) return 104;
  return 48;
}

/**
 * Row heights already measured, per chat, so coming back to one doesn't guess
 * them again and correct the list while it scrolls. Only valid for one width.
 */
const measuredRows = new Map<string, { width: number; rows: VirtualItem[] }>();

interface TimelineProps {
  chatId: string;
  isGroup: boolean;
  messages: MessageRecord[];
  /** True until this chat's messages have been read for the first time */
  loading?: boolean;
  /** `still`: started by a key, so the list doesn't glide there. */
  jumpTarget?: { messageId: string; still?: boolean } | null;
  onJumpHandled?: () => void;
  /** Asks for a message that may have to be loaded first; it comes back as `jumpTarget`. */
  onJump?: (messageId: string) => void;
  /** A private reply answers a message in another chat. */
  onOpenMessage?: (chatId: string, messageId: string) => void;
  topInset?: number;
  bottomInset?: number;
  /** Changes when the column changes width in one step (the drawer) */
  widthKey?: string;
  /** Called when the beginning of what is loaded comes near. */
  onNeedOlder?: () => void;
}

const OLDER_FROM = 1400;
/** Over the dots, as much as between them and the message box. */
const TYPING_GAP = 14;

/**
 * Mounted with `key={chatId}`: every chat gets a fresh list that starts at its
 * end (or where the new messages begin, when they don't all fit), so nothing here has to handle one chat turning into another.
 */
export const Timeline = memo(function Timeline({
  chatId,
  isGroup,
  messages: all,
  loading = false,
  jumpTarget,
  onJumpHandled,
  onJump,
  onOpenMessage,
  topInset: insetNow = 68,
  bottomInset: insetBelow = 92,
  widthKey = '',
  onNeedOlder,
}: TimelineProps) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);

  // Something came to lie over the top. The list makes room once nobody scrolls:
  // moving it in the middle of a scroll would stop that scroll
  const [topInset, setTopInset] = useState(insetNow);
  useEffect(() => {
    if (insetNow === topInset) return;
    let id = 0;
    const settle = () => {
      const still = performance.now() - lastScrollAtRef.current;
      if (still > 180) setTopInset(insetNow);
      else id = window.setTimeout(settle, 200 - still);
    };
    settle();
    return () => window.clearTimeout(id);
  }, [insetNow, topInset]);
  const lastScrollAtRef = useRef(Number.NEGATIVE_INFINITY);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const prevScrollTopRef = useRef(0);
  const scrollIdleTimerRef = useRef<number | null>(null);
  const programmaticTimerRef = useRef<number | null>(null);
  const freshTimersRef = useRef<Map<string, number>>(new Map());
  const contentRef = useRef<HTMLDivElement>(null);
  const glideRef = useRef<Animation | null>(null);
  const glideArmedRef = useRef(false);
  const settledRef = useRef(false);
  const prevRowCountRef = useRef(0);
  const prevLastKeyRef = useRef<string | undefined>(undefined);
  const prevTopInsetRef = useRef(topInset);
  const prevBottomInsetRef = useRef(insetBelow);
  const lastUserScrollAtRef = useRef(Number.NEGATIVE_INFINITY);
  const holdEndUntil = useRef(0);
  /** Somebody scrolled or jumped here since the chat was opened. */
  const movedRef = useRef(false);
  /** null until the chat's first messages are in: those were already there */
  const knownIdsRef = useRef<Set<string> | null>(null);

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

  // Whoever writes has a bubble under the last message. It is room below the list,
  // not a row of it, so it comes and goes the way the reply strip does
  const [typing, dropTyping] = useTypingNow(chatId);
  const typingRef = useRef<HTMLDivElement>(null);
  const [grown, setGrown] = useState<GrownFrom | null>(null);
  useEffect(() => {
    if (!grown) return;
    const id = window.setTimeout(() => {
      // It has arrived: the ordinary entrance must not play after it
      setFreshIds((prev) => new Set([...prev].filter((m) => m !== grown.id)));
      setGrown(null);
    }, 400 * (useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1));
    return () => window.clearTimeout(id);
  }, [grown]);

  // Deleted for me, or the whole chat cleared: they fade where they stand, then
  // the others close the gap
  const typingSize = useRef({ width: TYPING_BOX.width.typing as number, height: TYPING_BOX.height as number, x: 0 });
  const [seen, setSeen] = useState(all);
  const [leaving, setLeaving] = useState<Map<string, MessageRecord>>(() => new Map());
  if (seen !== all) {
    setSeen(all);
    const now = new Map(all.map((m) => [m.id, m]));
    const out = seen.filter((m) => {
      const after = now.get(m.id);
      return !isGone(m) && (after ? isGone(after) : all.length === 0);
    });
    // What they were writing: their bubble becomes it
    const last = all[all.length - 1];
    const writer =
      typing && !typing.leaving && last && !last.fromMe && !seen.some((m) => m.id === last.id)
        ? typing.people.find((p) => !isGroup || p.id === last.senderId || (p.name && p.name === last.senderName))
        : undefined;
    if (last && writer) {
      const rest = typing!.people.filter((p) => p !== writer);
      setGrown({ id: last.id, state: writer.state, ...typingSize.current });
      if (rest.length === 0) dropTyping();
    }
    if (out.length > 0) setLeaving(new Map([...leaving, ...out.map((m) => [m.id, m] as const)]));
  }
  useEffect(() => {
    if (leaving.size === 0) return;
    const ms = LEAVE_MS * (useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1);
    const id = window.setTimeout(() => setLeaving(new Map()), ms);
    return () => window.clearTimeout(id);
  }, [leaving]);
  const messages = useMemo(
    () =>
      all.length === 0
        ? [...leaving.values()]
        : all.flatMap((m) => (isGone(m) ? (leaving.get(m.id) ?? []) : [m])),
    [all, leaving],
  );

  const newFrom = useLannerStore((s) => (s.newFrom?.chatId === chatId ? s.newFrom : null));
  const rows = useMemo(() => buildTimelineRows(messages, newFrom), [messages, newFrom]);
  // Together, before the first of them is shown: one by one the colours would go by who is drawn first
  useMemo(() => {
    if (isGroup && messages[0]) {
      giveColours(colourGroup(messages[0]), messages.flatMap((m) => (m.fromMe || m.kind === 'system' ? [] : [m.senderId])));
    }
  }, [isGroup, messages]);

  const lastMessage = messages[messages.length - 1];
  const showsTyping = typing !== null && lastMessage !== undefined;
  const joined =
    showsTyping &&
    typing.people.length === 1 &&
    !lastMessage.fromMe &&
    lastMessage.kind !== 'system' &&
    (!isGroup || lastMessage.senderId === typing.people[0]!.id) &&
    getDayKey(lastMessage.createdAt) === getDayKey(new Date().toISOString()) &&
    Date.now() - Date.parse(lastMessage.createdAt) <= CLUSTER_WINDOW_MS;
  const typingRoom = showsTyping ? TYPING_GAP + TYPING_BOX.height : 0;
  const bottomInset = insetBelow + typingRoom;
  useLayoutEffect(() => {
    const box = typingRef.current?.querySelector<HTMLElement>('.bg-in');
    if (box) typingSize.current = { width: box.offsetWidth, height: box.offsetHeight, x: Number(box.dataset.room) - (isGroup ? FACE_ROOM : 0) };
  });

  // Read by callbacks that must stay the same function across new messages,
  // otherwise every memoised bubble would render again on every send
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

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
    estimateSize: (index) => estimateRowSize(rows[index]),
    initialMeasurementsCache: measuredRows.get(chatId)?.rows,
    // Start at the end, so the first render already holds the newest messages
    initialOffset: () =>
      Math.max(
        0,
        rows.reduce((sum, row) => sum + estimateRowSize(row), 0) +
          topInset +
          bottomInset -
          INITIAL_VIEWPORT_HEIGHT,
      ),
    paddingStart: topInset,
    paddingEnd: bottomInset,
    overscan: 10,
    useFlushSync: false,
    initialRect: { width: 820, height: INITIAL_VIEWPORT_HEIGHT },
  });

  const totalSize = virtualizer.getTotalSize();

  // A long text grows downwards from where it is read, also at the end of the chat
  const openUp = useCallback(() => {
    stickToBottomRef.current = false;
    window.setTimeout(() => scrollRef.current?.dispatchEvent(new Event('scroll')), 120);
  }, []);

  // Older messages came in above: what is on the screen stays where it is
  const topRef = useRef<{ key: string; start: number } | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const starts = virtualizer.measurementsCache;
    const before = topRef.current;
    if (el && before && !stickToBottomRef.current) {
      const at = rows.findIndex((r) => r.key === before.key);
      const by = (starts[at]?.start ?? before.start) - before.start;
      if (at > 1 && by > 0) {
        el.scrollTop += by;
        prevScrollTopRef.current = el.scrollTop;
      }
    }
    const first = rows.findIndex((r) => r.type === 'message');
    topRef.current = first === -1 ? null : { key: rows[first]!.key, start: starts[first]?.start ?? 0 };
  }, [rows, virtualizer]);

  // A page shorter than the window can't be scrolled to its beginning
  useEffect(() => {
    const el = scrollRef.current;
    if (!loading && el && rows.length > 0 && el.scrollTop < OLDER_FROM) onNeedOlder?.();
  }, [loading, onNeedOlder, rows.length]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const known = measuredRows.get(chatId);
    if (el && known && known.width !== el.clientWidth) {
      measuredRows.delete(chatId);
      virtualizer.measure();
    }
    return () => {
      if (el) {
        measuredRows.set(chatId, {
          width: el.clientWidth,
          rows: virtualizer.takeSnapshot(),
        });
      }
    };
  }, [chatId, virtualizer]);

  // The column just changed width and its text wrapped again. Measure now, not
  // a frame later, or the messages jump twice.
  const prevWidthKeyRef = useRef(widthKey);
  useLayoutEffect(() => {
    if (prevWidthKeyRef.current === widthKey) return;
    prevWidthKeyRef.current = widthKey;
    contentRef.current
      ?.querySelectorAll<HTMLElement>('[data-index]')
      .forEach((node) => virtualizer.measureElement(node));
  }, [virtualizer, widthKey]);

  const updateStickyDate = useCallback(
    (currentTop: number) => {
      const vItems = virtualizer.getVirtualItems();
      if (rows.length === 0 || vItems.length === 0) {
        setStickyDateLabel((prev) => (prev === null ? prev : null));
        return;
      }
      const headerBottom = currentTop + topInset - 8;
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

  // How far down the chat has been seen, and how many that came in are below
  const reachedRef = useRef<{ id: string; createdAt: string } | null>(null);
  const [below, setBelow] = useState(0);
  const lookBelow = useCallback(() => {
    const el = scrollRef.current;
    const now = rowsRef.current;
    if (!el || now.length === 0) return;
    const edge = el.scrollTop + el.clientHeight - insetBelow;
    let last = virtualizer.getVirtualItemForOffset(edge)?.index ?? -1;
    // Only its first line in sight isn't seen
    if ((virtualizer.measurementsCache[last]?.end ?? 0) > edge + 24) last -= 1;
    const reached = reachedRef.current;
    let from = reached ? lastRow(now, (m) => m.id === reached.id) : -1;
    // It is gone (deleted): by the time then
    if (reached && from === -1) from = lastRow(now, (m) => m.createdAt <= reached.createdAt);
    for (let i = Math.min(last, now.length - 1); i > from; i -= 1) {
      const row = now[i]!;
      if (row.type !== 'message') continue;
      reachedRef.current = { id: row.message.id, createdAt: row.message.createdAt };
      from = i;
      break;
    }
    let count = 0;
    for (let i = from + 1; i < now.length; i += 1) {
      const row = now[i]!;
      if (row.type === 'message' && !row.message.fromMe && row.message.kind !== 'system') count += 1;
    }
    setBelow(count);
  }, [insetBelow, virtualizer]);

  const pinScrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    if (el.scrollHeight > el.clientHeight) {
      el.scrollTop = el.scrollHeight;
    }
    prevScrollTopRef.current = el.scrollTop;
    setShowJumpButton(false);
    window.requestAnimationFrame(() => {
      clearProgrammaticFlag();
    });
  }, [clearProgrammaticFlag]);

  /**
   * The list has just scrolled by `shift` px in one step. Draw it where it was
   * and let it travel to its new place: a transform, so the compositor does it.
   */
  const glideBy = useCallback((shift: number) => {
    const content = contentRef.current;
    const viewport = scrollRef.current;
    if (!content || !viewport || typeof content.animate !== 'function') return;
    if (prefersReducedMotion()) return;

    // Interrupted halfway (two quick sends): go on from where it is now
    let offset = shift;
    if (glideRef.current?.playState === 'running') {
      offset += new DOMMatrixReadOnly(getComputedStyle(content).transform).m42;
    }
    glideRef.current?.cancel();
    if (Math.abs(offset) < 1) return;
    // No further than there are messages drawn: from far away it is only the last bit
    const most = viewport.clientHeight * GLIDE_WINDOWS;
    offset = Math.max(-most, Math.min(most, offset));
    glideRef.current = playGlide(
      content,
      [
        { transform: `translateY(${offset}px)` },
        { transform: 'translateY(0)' },
      ],
      useLannerStore.getState().slowMo,
    );
  }, []);

  /**
   * Scrolls, draws what is there, and glides the last bit: all before the next
   * frame. The library hears of a scroll one frame late, so it is told here.
   */
  const travel = useCallback(
    (go: () => void, still = false) => {
      const el = scrollRef.current;
      if (!el) return;
      const before = el.scrollTop;
      // Twice: rows that were never drawn are measured in the first round
      for (let i = 0; i < 2; i += 1) {
        flushSync(() => {
          go();
          el.dispatchEvent(new Event('scroll'));
        });
      }
      const shift = el.scrollTop - before;
      if (!still && Math.abs(shift) >= 1) glideBy(shift);
    },
    [glideBy],
  );

  const goToEnd = useCallback(() => {
    if (rowsRef.current.length === 0) return;
    stickToBottomRef.current = true;
    holdEndUntil.current = performance.now() + HOLD_END_MS;
    travel(pinScrollToBottom);
  }, [pinScrollToBottom, travel]);

  /** First to where the new ones begin, if that is still below; then to the end. */
  const goDown = () => {
    const el = scrollRef.current;
    const line = virtualizer.measurementsCache[rows.findIndex((r) => r.type === 'new')];
    if (!el || !line || line.start < el.scrollTop + el.clientHeight / 2) return goToEnd();
    stickToBottomRef.current = false;
    travel(() => {
      const start = virtualizer.measurementsCache[line.index]!.start;
      el.scrollTop = start - topInset - ABOVE_LINE;
    });
  };

  // Sent: to the end at once, also while a photo or a recording is still handed over
  const sent = useLannerStore((s) => s.sentFrom);
  const sentRef = useRef(sent);
  useEffect(() => {
    if (sent === sentRef.current) return;
    sentRef.current = sent;
    // A task of its own: the list can't be drawn while this one is being shown
    if (sent?.chatId === chatId) queueMicrotask(goToEnd);
  }, [chatId, goToEnd, sent]);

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

  // Layout phase, so the list is already in its final place on the first paint.
  // First: which messages are new, and does the list follow them?
  useLayoutEffect(() => {
    if (loading) return;
    const known = knownIdsRef.current;
    if (known === null) {
      knownIdsRef.current = new Set(messages.map((m) => m.id));
      return;
    }

    // Gone, and maybe back later: then it comes in like a new one
    if (known.size > messages.length) {
      const here = new Set(messages.map((m) => m.id));
      for (const id of known) if (!here.has(id)) known.delete(id);
    }
    const newlyAdded: string[] = [];
    // Older ones, loaded above the first: they were there already
    let old = messages.some((m) => known.has(m.id));
    for (const msg of messages) {
      if (known.has(msg.id)) {
        old = false;
        continue;
      }
      known.add(msg.id);
      if (!old) newlyAdded.push(msg.id);
    }
    // Many at once are the phone's old chats, not somebody writing
    if (newlyAdded.length === 0 || newlyAdded.length > 8) return;

    const newest = messages[messages.length - 1];
    if (newest?.fromMe && newlyAdded.includes(newest.id)) {
      stickToBottomRef.current = true;
    }
    setFreshIds((prev) => new Set([...prev, ...newlyAdded]));
    // With the frame that first shows them: a photo takes a few to draw
    window.requestAnimationFrame(() => newlyAdded.forEach(bubbleComes));
    for (const id of newlyAdded) {
      const timer = window.setTimeout(() => {
        handleEntranceComplete(id);
      }, 450 * (useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1));
      freshTimersRef.current.set(id, timer);
    }
  }, [handleEntranceComplete, loading, messages]);

  // The bar with the pinned message lies over the list; the text under it stays
  useLayoutEffect(() => {
    const by = topInset - prevTopInsetRef.current;
    prevTopInsetRef.current = topInset;
    const el = scrollRef.current;
    if (by === 0 || !el) return;
    const before = el.scrollTop;
    if (stickToBottomRef.current) el.scrollTop = el.scrollHeight;
    else el.scrollTop = before + by;
    prevScrollTopRef.current = el.scrollTop;
    // A short chat has nowhere to scroll to and moves down a little
    if (settledRef.current) glideBy(el.scrollTop - before - by);
  }, [glideBy, topInset]);

  // Then: keep the end in view when rows arrive, are measured, or the composer
  // changes height, and glide when it was an arrival or the composer.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    // Only at the end: one that came back in the middle moves its neighbours itself
    const lastKey = rows[rows.length - 1]?.key;
    const grew = rows.length > prevRowCountRef.current && lastKey !== prevLastKeyRef.current;
    prevLastKeyRef.current = lastKey;
    const insetChanged = bottomInset !== prevBottomInsetRef.current;
    prevRowCountRef.current = rows.length;
    prevBottomInsetRef.current = bottomInset;
    if (!el || rows.length === 0) return;

    // Opened with more new ones than fit: it begins at their line. Again after each
    // measuring, until it is shown; whoever scrolls or jumps meanwhile is left alone
    const line = virtualizer.measurementsCache[rows.findIndex((r) => r.type === 'new')];
    if (!settledRef.current && !movedRef.current && line) {
      const room = el.clientHeight - topInset - bottomInset;
      if (room > 0 && totalSize - bottomInset - line.start > room) {
        stickToBottomRef.current = false;
        reachedRef.current = null;
        const to = Math.max(0, Math.round(line.start - topInset - ABOVE_LINE));
        if (Math.abs(el.scrollTop - to) >= 1) {
          el.scrollTop = to;
          prevScrollTopRef.current = el.scrollTop;
          el.dispatchEvent(new Event('scroll'));
        }
        lookBelow();
        return;
      }
      stickToBottomRef.current = true;
    }
    if (!stickToBottomRef.current) return;

    if (settledRef.current && (grew || insetChanged)) {
      // Stays armed for this frame: the new row is measured in a second pass
      glideArmedRef.current = true;
      window.requestAnimationFrame(() => {
        glideArmedRef.current = false;
      });
    }

    const before = prevScrollTopRef.current;
    pinScrollToBottom();
    const shift = el.scrollTop - before;
    if (glideArmedRef.current && Math.abs(shift) >= 1) {
      glideBy(shift);
    }
  }, [bottomInset, glideBy, lookBelow, pinScrollToBottom, rows, topInset, totalSize, virtualizer]);

  useLayoutEffect(lookBelow, [lookBelow, rows]);

  // Opening a chat is still: motion only starts once it has been shown
  useEffect(() => {
    if (rows.length === 0 || settledRef.current) return;
    const id = window.setTimeout(() => {
      settledRef.current = true;
    }, 120);
    return () => window.clearTimeout(id);
  }, [rows.length]);

  // A message changed its height where it stands (deleted and brought back, a
  // reaction, an edit): the others travel to their new places instead of jumping
  const shape = useMemo(
    () =>
      messages
        .map((m) => (m.deleted ? 'd' : `${m.reactions.length > 0 ? 'r' : ''}${m.editedAt ?? ''}`))
        .join('|'),
    [messages],
  );
  const lastId = messages[messages.length - 1]?.id;
  const placesRef = useRef<{ shape: string; count: number; lastId?: string; tops: Map<string, number> }>({
    shape,
    count: messages.length,
    tops: new Map(),
  });
  const shapeMovesUntil = useRef(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    const last = placesRef.current;
    if (last.shape !== shape && (messages.length <= last.count || lastId === last.lastId)) {
      shapeMovesUntil.current = performance.now() + 120;
      content
        .querySelectorAll<HTMLElement>('[data-index]')
        .forEach((node) => virtualizer.measureElement(node));
    }
    const moves =
      performance.now() < shapeMovesUntil.current &&
      typeof el.animate === 'function' &&
      !prefersReducedMotion();
    const tops = new Map<string, number>();
    for (const item of virtualizer.getVirtualItems()) {
      const key = String(item.key);
      const top = item.start - el.scrollTop;
      tops.set(key, top);
      const before = last.tops.get(key);
      if (!moves || before === undefined || Math.abs(before - top) < 1) continue;
      const inner = content.querySelector(`[data-index="${item.index}"]`)?.firstElementChild;
      if (inner) {
        playGlide(
          inner,
          [{ transform: `translateY(${before - top}px)` }, { transform: 'none' }],
          useLannerStore.getState().slowMo,
        );
      }
    }
    placesRef.current = { shape, count: messages.length, lastId, tops };
  });

  const jumpToMessage = useCallback(
    (messageId: string, still = false) => {
      const idx = rowsRef.current.findIndex(
        (r) => r.type === 'message' && r.message.id === messageId,
      );
      if (idx === -1) return;
      movedRef.current = true;
      setHighlightedId(messageId);
      if (still) {
        const list = scrollRef.current?.getBoundingClientRect();
        const bubble = scrollRef.current
          ?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`)
          ?.getBoundingClientRect();
        const inView =
          list &&
          bubble &&
          bubble.top >= list.top + topInset &&
          bubble.bottom <= list.bottom - bottomInset;
        if (inView) return;
      }
      stickToBottomRef.current = false;
      holdEndUntil.current = 0;
      travel(() => virtualizer.scrollToIndex(idx, { align: 'center' }), still);
    },
    [bottomInset, topInset, travel, virtualizer],
  );

  // Used once: kept, it would jump again the next time this chat is opened
  useEffect(() => {
    if (!jumpTarget?.messageId || loading) return;
    const { messageId, still } = jumpTarget;
    queueMicrotask(() => jumpToMessage(messageId, still));
    onJumpHandled?.();
  }, [jumpTarget, jumpToMessage, loading, onJumpHandled]);

  useEffect(() => {
    if (!highlightedId) return;
    const timer = window.setTimeout(() => setHighlightedId(null), 1800);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    lastScrollAtRef.current = performance.now();
    const currentTop = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 120;

    updateStickyDate(currentTop);
    lookBelow();
    if (currentTop < OLDER_FROM) onNeedOlder?.();

    // Only a scroll the user makes shows the date: opening the drawer also
    // scrolls the list, because its text wraps again
    const now = performance.now();
    if (
      !programmaticScrollRef.current &&
      now - lastUserScrollAtRef.current < USER_SCROLL_WINDOW_MS &&
      Math.abs(currentTop - prevScrollTopRef.current) >= 1
    ) {
      lastUserScrollAtRef.current = now;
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
      now > holdEndUntil.current &&
      currentTop < prevScrollTopRef.current - 2
    ) {
      stickToBottomRef.current = false;
      setShowJumpButton(rows.length > 0);
    } else if (!stickToBottomRef.current) {
      setShowJumpButton(rows.length > 0);
    }

    prevScrollTopRef.current = currentTop;
  }, [clearProgrammaticFlag, lookBelow, onNeedOlder, rows.length, updateStickyDate]);

  const noteUserInput = useCallback(() => {
    holdEndUntil.current = 0;
    movedRef.current = true;
    lastUserScrollAtRef.current = performance.now();
  }, []);

  const virtualItems = virtualizer.getVirtualItems();

  const between = (a: number, b: number): string[] => {
    const can = (i: number) => {
      const row = rows[i];
      return row?.type === 'message' && !row.message.deleted && row.message.kind !== 'system' ? row.message.id : null;
    };
    const at = (y: number) => virtualizer.getVirtualItemForOffset(y)?.index ?? 0;
    const [from, to] = [at(Math.min(a, b)), at(Math.max(a, b))];
    const over: string[] = [];
    for (let i = from; i <= to; i += 1) {
      const id = can(i);
      if (id) over.push(id);
    }
    if (over.length > 0) return a <= b ? over : over.reverse();
    // Between two messages, on a day or below the last one: the nearest
    for (let by = 1; by < rows.length; by += 1) {
      const id = can(from - by) ?? can(to + by);
      if (id) return [id];
    }
    return [];
  };
  useFoundWords(contentRef, chatId);
  const dragSelect = useDragSelect(scrollRef, between, { top: insetNow, bottom: insetBelow }, (id) => {
    const i = rows.findIndex((row) => row.type === 'message' && row.message.id === id);
    return virtualizer.measurementsCache[i]?.start;
  });

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* The day, while scrolling */}
      <div
        aria-hidden="true"
        className="travel pointer-events-none absolute inset-x-0 top-0 z-[25] flex h-8 items-center justify-center"
        style={{ transform: `translateY(${insetNow - 4}px)` }}
      >
        <AnimatePresence mode="wait">
          {isScrolling && stickyDateLabel && (
            <motion.span
              key={stickyDateLabel}
              initial={{ opacity: 0, y: -8, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.94, transition: leave }}
              transition={snappy}
              className={DAY_CHIP}
            >
              {stickyDateLabel}
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onWheel={noteUserInput}
        onTouchMove={noteUserInput}
        onPointerDown={(e) => {
          noteUserInput();
          dragSelect(e);
        }}
        // From the empty space a drag chooses messages, not letters
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target as HTMLElement).closest('.bubble, button, a, input') && e.nativeEvent.offsetX < e.currentTarget.clientWidth) e.preventDefault();
        }}
        onKeyDown={noteUserInput}
        role="log"
        aria-label="Message history"
        aria-live="polite"
        className="@container min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-[clamp(14px,4cqw,56px)] outline-none"
        tabIndex={-1}
        // What Tab goes to stops clear of the header and the message box
        style={{ scrollPaddingTop: topInset, scrollPaddingBottom: bottomInset }}
      >
        {rows.length === 0 && loading ? null : rows.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="content-in rounded-xl bg-in px-4 py-2.5 text-[14px] text-ink2">
              No messages yet. Write the first one below.
            </p>
          </div>
        ) : (
          // The outer box clips, so gliding content never counts as extra
          // scroll height (which would move the end while pinning to it)
          <div
            className="relative mx-auto w-full max-w-[1000px] overflow-y-clip"
            style={{ height: `${totalSize}px` }}
          >
          <div ref={contentRef} className="absolute inset-0">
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
                    <div role="separator" aria-label={row.label} className="flex justify-center pt-5 pb-1.5">
                      <span className={DAY_CHIP}>{row.label}</span>
                    </div>
                  ) : row.type === 'new' ? (
                    <div role="separator" aria-label={row.label} data-new-line className="flex items-center gap-3 pt-4 pb-0.5">
                      <span className="h-px flex-1 bg-green-text/35" />
                      <span className={cn(DAY_CHIP, 'text-green-text')}>{row.label}</span>
                      <span className="h-px flex-1 bg-green-text/35" />
                    </div>
                  ) : (
                    <div style={{ paddingTop: `${row.topGapPx}px` }}>
                      <Bubble
                        message={row.message}
                        isGroup={isGroup}
                        clusterPosition={row.clusterPosition}
                        leaving={leaving.get(row.message.id) === row.message}
                        quotedMessage={
                          // As it is now: it may have been edited or taken back since
                          (row.message.replyToMessageId && messagesById.get(row.message.replyToMessageId)) || row.message.quoted || null
                        }
                        highlighted={highlightedId === row.message.id}
                        animateEntrance={freshIds.has(row.message.id) && grown?.id !== row.message.id}
                        grownFrom={grown?.id === row.message.id ? grown : null}
                        onEntranceComplete={handleEntranceComplete}
                        onJumpToMessage={onJump}
                        onOpenMessage={onOpenMessage}
                        onOpenUp={openUp}
                      />
                    </div>
                  )}
                </div>
              );
            })}
            {showsTyping && (
              <div ref={typingRef} className="absolute inset-x-0" style={{ bottom: insetBelow }}>
                <TypingBubble
                  chatId={chatId}
                  now={typing}
                  joined={joined}
                  faces={isGroup}
                />
              </div>
            )}
          </div>
          </div>
        )}
      </div>

      <AnimatePresence>
        {showJumpButton && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 12, scale: 0.7 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.7, transition: leave }}
            transition={snappy}
            onClick={goDown}
            aria-label={below > 0 ? `Go to the newest message, ${below} new below` : 'Go to the newest message'}
            title="Go to the newest message"
            style={{ bottom: `${insetBelow + 6}px` }}
            className="press focus-ring absolute right-5 z-30 flex h-10 w-10 items-center justify-center rounded-full bg-raised text-ink2 shadow-(--c-shadow) hover:text-ink"
          >
            <ChevronDown size={22} strokeWidth={1.75} aria-hidden="true" />
            <span className="absolute -top-2">
              <Count value={below} />
            </span>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
});
