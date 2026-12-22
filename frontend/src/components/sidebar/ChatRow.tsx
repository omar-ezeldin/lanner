import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  CheckCheck,
  ChevronDown,
  Pin,
  PinOff,
} from 'lucide-react';
import { memo, useCallback, useState } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { Count } from '@/components/ui/Count';
import { Menu, MenuItem, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { Ticks } from '@/components/ui/Ticks';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { formatSidebarTime } from '@/lib/format';
import { messagePreview } from '@/lib/preview';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary } from '@/transport';

export const ROW_HEIGHT = 70;

export const ChatRow = memo(function ChatRow({
  chat,
  active,
  onOpen,
}: {
  chat: ChatSummary;
  active: boolean;
  onOpen: (chatId: string) => void;
}) {
  const typing = useLannerStore((s) => s.typingByChat[chat.id]);
  const draft = useLannerStore((s) =>
    active ? undefined : s.composer.draftByChat[chat.id] || chat.draftText,
  );
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);

  const last = chat.lastMessage;
  const titleDir = getBidiProps(chat.title);
  const text = draft ?? (last ? messagePreview(last) : 'No messages yet');
  const textDir = getBidiProps(text);
  const sender =
    chat.isGroup && last && !last.fromMe && !draft
      ? `${last.senderName?.split(' ')[0] ?? ''}: `
      : '';

  return (
    <div className="group/row relative h-full px-2">
      <button
        type="button"
        data-chat-id={chat.id}
        aria-current={active ? 'true' : undefined}
        onClick={() => onOpen(chat.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuAt({ x: e.clientX, y: e.clientY, byKey: e.clientX === 0 });
        }}
        className={cn(
          'focus-ring-in flex h-full w-full items-center gap-3 rounded-xl px-2.5 text-start',
          // A file is held over it
          'data-drop:outline-2 data-drop:-outline-offset-2 data-drop:outline-green-text data-drop:outline-dashed',
          !active && 'hover:bg-hover',
          menuAt && 'bg-hover',
        )}
      >
        <span className="relative">
          <Avatar
            name={chat.title}
            seed={chat.id}
            url={chat.avatarUrl}
            isGroup={chat.isGroup}
            isSelfChat={chat.isSelfChat}
            size={48}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <bdi
              dir={titleDir.dir}
              lang={titleDir.lang}
              className="min-w-0 flex-1 truncate text-left text-[15px] leading-6 font-semibold text-ink"
            >
              {chat.title}
            </bdi>
            <time
              dateTime={chat.lastActivityAt}
              className={cn(
                'travel shrink-0 text-[12px] tabular-nums group-focus-within/row:-translate-x-6 group-hover/row:-translate-x-6',
                chat.unreadCount > 0 && !chat.isMuted
                  ? 'font-semibold text-green-text'
                  : 'text-ink3',
              )}
            >
              {formatSidebarTime(chat.lastActivityAt)}
            </time>
          </span>
          <span className="flex h-5 items-center gap-1.5 text-[14px] text-ink2">
            {typing ? (
              <span className="min-w-0 flex-1 truncate text-green-text">
                {chat.isGroup && typing.participantName
                  ? `${typing.participantName.split(' ')[0]} is `
                  : ''}
                {typing.state === 'recording' ? 'recording…' : 'typing…'}
              </span>
            ) : (
              <>
                {draft ? (
                  <span className="shrink-0 text-green-text">Draft:</span>
                ) : (
                  last?.fromMe &&
                  !last.deleted && <Ticks status={last.status} className="shrink-0 text-ink3" />
                )}
                {sender && <bdi className="-me-0.5 max-w-[45%] shrink-0 truncate">{sender}</bdi>}
                {/* Its own box with its own direction: cut off at its end, not its start */}
                <span className="flex min-w-0 flex-1">
                  <span
                    dir={textDir.dir}
                    lang={textDir.lang}
                    className={cn('min-w-0 truncate', last?.deleted && !draft && 'italic')}
                  >
                    {text}
                  </span>
                </span>
              </>
            )}
            {chat.isMuted && (
              <BellOff size={14} strokeWidth={1.75} aria-label="Muted" className="shrink-0 text-ink3" />
            )}
            {chat.isPinned && (
              <Pin size={14} strokeWidth={1.75} aria-label="Pinned" className="shrink-0 text-ink3" />
            )}
            <Count value={chat.unreadCount} quiet={chat.isMuted} />
          </span>
        </span>
      </button>

      {/* In the corner the time makes room for, so it covers nothing */}
      <button
        type="button"
        aria-label={`Options for ${chat.title}`}
        aria-haspopup="menu"
        aria-expanded={menuAt !== null}
        title="Options"
        onClick={(e) => setMenuAt(pointBelow(e.currentTarget, e.detail === 0))}
        className={cn(
          'fade focus-ring-in absolute top-3 right-4 flex h-6 w-6 items-center justify-center rounded-full text-ink2 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:text-ink',
          menuAt && 'opacity-100',
        )}
      >
        <ChevronDown
          size={18}
          strokeWidth={1.75}
          aria-hidden="true"
          className="travel"
          style={{ transform: menuAt ? 'rotate(180deg)' : 'none' }}
        />
      </button>

      <ChatMenu chat={chat} at={menuAt} onClose={closeMenu} />
    </div>
  );
});

export function ChatMenu({
  chat,
  at,
  onClose,
}: {
  chat: ChatSummary;
  at: MenuPoint | null;
  onClose: () => void;
}) {
  const togglePin = useLannerStore((s) => s.togglePin);
  const toggleMute = useLannerStore((s) => s.toggleMute);
  const toggleArchive = useLannerStore((s) => s.toggleArchive);
  const markChatRead = useLannerStore((s) => s.markChatRead);
  const act = (action: (id: string) => Promise<void>) => () => {
    onClose();
    void action(chat.id);
  };
  return (
    <Menu at={at} label={`Options for ${chat.title}`} onClose={onClose}>
      {chat.unreadCount > 0 && (
        <MenuItem icon={CheckCheck} onSelect={act(markChatRead)}>
          Mark as read
        </MenuItem>
      )}
      {!chat.isArchived && (
        <MenuItem icon={chat.isPinned ? PinOff : Pin} onSelect={act(togglePin)}>
          {chat.isPinned ? 'Unpin' : 'Pin to the top'}
        </MenuItem>
      )}
      <MenuItem icon={chat.isMuted ? Bell : BellOff} onSelect={act(toggleMute)}>
        {chat.isMuted ? 'Unmute' : 'Mute'}
      </MenuItem>
      <MenuItem icon={chat.isArchived ? ArchiveRestore : Archive} onSelect={act(toggleArchive)}>
        {chat.isArchived ? 'Move back to chats' : 'Archive'}
      </MenuItem>
    </Menu>
  );
}
