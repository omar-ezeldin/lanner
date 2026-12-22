import { CheckCheck, ChevronDown } from 'lucide-react';
import { memo, useCallback, useState } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { Count } from '@/components/ui/Count';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { unreadOf } from '@/lib/communities';
import { formatSidebarTime } from '@/lib/format';
import { messagePreview } from '@/lib/preview';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatCommunity, ChatSummary } from '@/transport';

/** A community: folded it speaks for all of its groups, open they stand under it. */
export const CommunityRow = memo(function CommunityRow({
  community,
  chats,
  open,
  active,
}: {
  community: ChatCommunity;
  chats: ChatSummary[];
  open: boolean;
  /** The open chat is one of the groups folded in here. */
  active: boolean;
}) {
  const setCommunityOpen = useLannerStore((s) => s.setCommunityOpen);
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const newest = chats[0]!;
  const drafted = useLannerStore((s) =>
    chats.find((c) => c.id !== s.activeChatId && (s.composer.draftByChat[c.id] || c.draftText)),
  );
  const unread = unreadOf(chats);
  const isNew = unread.count > 0 || unread.marked;
  const said = newest.lastMessage ? messagePreview(newest.lastMessage) : 'No messages yet';
  const dir = getBidiProps(said);
  return (
    <div className="relative h-full px-2">
      <button
        type="button"
        data-community={community.id}
        aria-expanded={open}
        aria-label={`${community.title}, community, ${chats.length} groups${isNew ? `, ${unread.count || ''} unread` : ''}`}
        onClick={() => setCommunityOpen(community.id, !open)}
        onContextMenu={(e) => {
          e.preventDefault();
          if (isNew) setMenuAt({ x: e.clientX, y: e.clientY, byKey: e.clientX === 0 });
        }}
        className={cn(
          'focus-ring-in flex h-full w-full items-center gap-3 rounded-xl px-2.5 text-start',
          'data-drop:outline-2 data-drop:-outline-offset-2 data-drop:outline-green-text data-drop:outline-dashed',
          !active && 'hover:bg-hover',
          menuAt && 'bg-hover',
        )}
      >
        {/* Square, so it isn't taken for a chat */}
        <Avatar name={community.title} seed={community.id} url={community.avatarUrl} size={48} className="rounded-[14px]" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <bdi className="min-w-0 flex-1 truncate text-left text-[15px] leading-6 font-semibold text-ink">
              {community.title}
            </bdi>
            <time
              dateTime={newest.lastActivityAt}
              className={cn(
                'fade shrink-0 text-[12px] tabular-nums',
                isNew && !unread.quiet ? 'font-semibold text-green-text' : 'text-ink3',
              )}
              style={{ opacity: open ? 0 : 1 }}
            >
              {formatSidebarTime(newest.lastActivityAt)}
            </time>
          </span>
          <span className="flex h-5 items-center gap-1.5 text-[14px] text-ink2">
            <span key={open ? 'open' : 'folded'} className="content-in flex min-w-0 flex-1">
              {open ? (
                `${chats.length} groups`
              ) : drafted ? (
                <>
                  <span className="shrink-0 pe-1 text-green-text">Draft in</span>
                  <bdi className="truncate">{drafted.title}</bdi>
                </>
              ) : (
                <>
                  <bdi className="max-w-[50%] shrink-0 truncate">{newest.title}</bdi>
                  <span className="pe-1">:</span>
                  <span dir={dir.dir} lang={dir.lang} className="min-w-0 truncate">
                    {said}
                  </span>
                </>
              )}
            </span>
            {/* Open, each group shows its own */}
            <Count value={open ? 0 : unread.count} marked={!open && unread.marked} quiet={unread.quiet} />
            <ChevronDown
              size={18}
              strokeWidth={1.75}
              aria-hidden="true"
              className="travel -me-0.5 shrink-0 text-ink2"
              style={{ transform: open ? 'rotate(180deg)' : 'none' }}
            />
          </span>
        </span>
      </button>
      <Menu at={menuAt} label={`Options for ${community.title}`} onClose={closeMenu}>
        <MenuItem
          icon={CheckCheck}
          onSelect={() => {
            closeMenu();
            const { markChatRead } = useLannerStore.getState();
            for (const c of chats) if (c.unreadCount > 0 || c.markedUnread) void markChatRead(c.id);
          }}
        >
          Mark all as read
        </MenuItem>
      </Menu>
    </div>
  );
});
