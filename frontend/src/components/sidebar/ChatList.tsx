import { useVirtualizer } from '@tanstack/react-virtual';
import { useMemo, useRef } from 'react';
import { ChatRow, ROW_HEIGHT } from '@/components/sidebar/ChatRow';
import { useListShift } from '@/motion/useListShift';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary } from '@/transport';

/** The rows. The mark of the open chat travels from one to the next. */
export function ChatList({
  chats,
  label,
  onOpen,
}: {
  chats: ChatSummary[];
  label: string;
  onOpen: (chatId: string) => void;
}) {
  const activeChatId = useLannerStore((s) => s.activeChatId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const ids = useMemo(() => chats.map((c) => c.id), [chats]);
  useListShift(scrollRef, ids, ROW_HEIGHT);

  const virtualizer = useVirtualizer({
    count: chats.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (i) => chats[i]?.id ?? i,
    estimateSize: () => ROW_HEIGHT,
    overscan: 6,
    initialRect: { width: 340, height: 720 },
  });

  const at = activeChatId ? ids.indexOf(activeChatId) : -1;
  const lastAt = useRef(at);
  if (at !== -1) lastAt.current = at;

  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label={label}
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pb-2"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const here = (e.target as HTMLElement).dataset.chatId;
        const next = here ? ids[ids.indexOf(here) + (e.key === 'ArrowDown' ? 1 : -1)] : undefined;
        if (!next) return;
        e.preventDefault();
        virtualizer.scrollToIndex(ids.indexOf(next));
        e.currentTarget.querySelector<HTMLElement>(`[data-chat-id="${CSS.escape(next)}"]`)?.focus();
      }}
    >
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        <div
          aria-hidden="true"
          className="travel absolute inset-x-2 top-0 rounded-xl bg-active"
          style={{
            height: ROW_HEIGHT,
            transform: `translateY(${Math.max(0, lastAt.current) * ROW_HEIGHT}px)`,
            opacity: at === -1 ? 0 : 1,
          }}
        />
        {virtualizer.getVirtualItems().map((item) => {
          const chat = chats[item.index];
          if (!chat) return null;
          return (
            <div
              key={chat.id}
              data-row-id={chat.id}
              className="absolute inset-x-0 top-0"
              style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}
            >
              <ChatRow chat={chat} active={chat.id === activeChatId} onOpen={onOpen} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
