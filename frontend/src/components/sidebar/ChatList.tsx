import { useVirtualizer } from '@tanstack/react-virtual';
import { useMemo, useRef, useState } from 'react';
import { ChatRow, ROW_HEIGHT, ROW_STEP } from '@/components/sidebar/ChatRow';
import { CommunityRow } from '@/components/sidebar/CommunityRow';
import { useRowDrag, type Held } from '@/components/sidebar/useRowDrag';
import { listRows, openKey, type ListRow } from '@/lib/communities';
import { cn } from '@/lib/cn';
import type { Moves } from '@/lib/moved';
import { useListShift } from '@/motion/useListShift';
import { useSlidingHover } from '@/motion/useSlidingHover';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary } from '@/transport';

const NONE: Moves = {};

/** The rows. The mark of the open chat travels from one to the next. */
export function ChatList({
  chats,
  label,
  grouped = false,
  onOpen,
}: {
  chats: ChatSummary[];
  label: string;
  /** The groups of a community under one row. */
  grouped?: boolean;
  onOpen: (chatId: string) => void;
}) {
  const activeChatId = useLannerStore((s) => s.activeChatId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const accountId = useLannerStore((s) => s.activeAccountId);
  const openCommunities = useLannerStore((s) => s.openCommunities);
  const setCommunityOpen = useLannerStore((s) => s.setCommunityOpen);
  const moves = useLannerStore((s) => (accountId && s.movedRows[accountId]) || NONE);
  const [held, setHeld] = useState<Held | null>(null);
  const rowsWith = useMemo(
    () => (with_: Moves) =>
      listRows(chats, (id) => openCommunities.includes(openKey(accountId, id)), with_, grouped),
    [accountId, chats, grouped, openCommunities],
  );
  const normal = useMemo(() => rowsWith(moves), [moves, rowsWith]);
  // While one is carried the others already stand as they would after it
  const rows = useMemo<ListRow[]>(() => {
    if (held?.move === undefined) return normal;
    const { [held.id]: _, ...rest } = moves;
    return rowsWith(held.move ? { ...rest, [held.id]: held.move } : rest);
  }, [held, moves, normal, rowsWith]);
  const drag = useRowDrag(scrollRef, normal, held, setHeld, rows, ROW_STEP);
  const ids = useMemo(() => rows.map((r) => r.id), [rows]);
  const inside = useMemo(() => new Set(rows.flatMap((r) => (r.kind === 'chat' && r.inside ? [r.id] : []))), [rows]);
  useListShift(scrollRef, ids, ROW_STEP, inside);
  const hover = useSlidingHover(rows.length, ROW_STEP, ids);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (i) => ids[i] ?? i,
    estimateSize: () => ROW_STEP,
    overscan: 6,
    initialRect: { width: 340, height: 720 },
  });

  // Folded away, the open chat is marked on its community
  const at = activeChatId
    ? rows.findIndex((r) =>
        r.kind === 'chat' ? r.id === activeChatId : !r.open && r.chats.some((c) => c.id === activeChatId),
      )
    : -1;
  const lastAt = useRef(at);
  if (at !== -1) lastAt.current = at;

  const draw = (row: ListRow) =>
    row.kind === 'community' ? (
      <CommunityRow community={row.community} chats={row.chats} open={row.open} moved={row.moved} />
    ) : (
      <ChatRow
        chat={row.chat}
        active={row.id === activeChatId}
        inside={row.inside}
        named={!grouped}
        moved={row.moved}
        onOpen={onOpen}
      />
    );
  const carried = rows.find((r) => r.id === drag.carried);

  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label={label}
      {...hover.handlers}
      onPointerDown={drag.onPointerDown}
      className={cn('min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pb-2', drag.dragging && 'cursor-grabbing')}
      onKeyDown={(e) => {
        const here = (e.target as HTMLElement).closest<HTMLElement>('[data-row-id]')?.dataset.rowId;
        const row = rows.find((r) => r.id === here);
        if (row?.kind === 'community' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
          e.preventDefault();
          setCommunityOpen(row.community.id, e.key === 'ArrowRight');
          return;
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const next = here ? ids[ids.indexOf(here) + (e.key === 'ArrowDown' ? 1 : -1)] : undefined;
        if (!next) return;
        e.preventDefault();
        virtualizer.scrollToIndex(ids.indexOf(next));
        e.currentTarget.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(next)}"] button`)?.focus();
      }}
    >
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        <div
          ref={hover.mark}
          aria-hidden="true"
          data-hover-mark
          className="hover-mark absolute inset-x-2 top-0 rounded-xl bg-hover"
          style={{ height: ROW_HEIGHT, visibility: drag.carried ? 'hidden' : undefined }}
        />
        <div
          aria-hidden="true"
          className="travel absolute inset-x-2 top-0 rounded-xl bg-active"
          style={{
            height: ROW_HEIGHT,
            transform: `translateY(${Math.max(0, lastAt.current) * ROW_STEP}px)`,
            opacity: at === -1 || rows[at]?.id === drag.carried ? 0 : 1,
          }}
        />
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index];
          if (!row) return null;
          return (
            <div
              key={row.id}
              data-row-id={row.id}
              className="absolute inset-x-0 top-0"
              style={{
                height: ROW_HEIGHT,
                transform: `translateY(${item.start}px)`,
                visibility: row.id === drag.carried ? 'hidden' : undefined,
              }}
            >
              {draw(row)}
            </div>
          );
        })}
        {carried && (
          <div
            ref={drag.copyRef}
            inert
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-20"
            style={{ height: ROW_HEIGHT }}
          >
            <div className="row-lifted absolute inset-x-2 inset-y-0 rounded-xl" />
            {draw(carried)}
          </div>
        )}
      </div>
    </div>
  );
}
