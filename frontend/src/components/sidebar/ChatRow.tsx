import { ArrowUpDown, BellOff, ChevronDown, Pin } from 'lucide-react';
import { Official } from '@/components/ui/Official';
import { memo, useCallback, useState } from 'react';
import { ChatMenu } from '@/components/chat/ChatMenu';
import { Avatar } from '@/components/ui/Avatar';
import { Count } from '@/components/ui/Count';
import { pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { Ticks } from '@/components/ui/Ticks';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { firstName, formatSidebarTime } from '@/lib/format';
import { messagePreview, reactionPreview } from '@/lib/preview';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary } from '@/transport';

export const ROW_HEIGHT = 70;
/** From one row to the next: two lit rows beside each other stay two. */
export const ROW_STEP = ROW_HEIGHT + 3;

export const ChatRow = memo(function ChatRow({
  chat,
  active,
  inside = false,
  named = false,
  moved = false,
  onOpen,
}: {
  chat: ChatSummary;
  active: boolean;
  /** Under its community. */
  inside?: boolean;
  /** Says which community it is from, where it stands alone. */
  named?: boolean;
  /** Stands where it was put by hand. */
  moved?: boolean;
  onOpen: (chatId: string) => void;
}) {
  const typing = useLannerStore((s) => s.typingByChat[chat.id]);
  const draft = useLannerStore((s) =>
    active ? undefined : (s.composer.draftByChat[chat.id] || chat.draftText)?.slice(0, 300),
  );
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);

  const reaction = draft ? null : reactionPreview(chat);
  const last = reaction ? undefined : chat.lastMessage;
  const titleDir = getBidiProps(chat.title);
  const text = draft ?? reaction ?? (last ? messagePreview(last) : 'No messages yet');
  const textDir = getBidiProps(text);
  const sender =
    chat.isGroup && last && !last.fromMe && !draft
      ? `${firstName(last.senderName ?? '')}: `
      : '';

  return (
    <div className="group/row relative h-full px-2">
      {inside && <span aria-hidden="true" className="pointer-events-none absolute top-0 -bottom-[3px] left-[30px] z-10 w-px bg-line" />}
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
          'focus-ring-in flex h-full w-full items-center gap-3 rounded-xl pe-2.5 text-start',
          inside ? 'ps-9' : 'ps-2.5',
          // A file is held over it
          'data-drop:outline-2 data-drop:-outline-offset-2 data-drop:outline-green-text data-drop:outline-dashed',
          menuAt && 'row-held',
        )}
      >
        <span className="relative">
          <Avatar
            name={chat.title}
            seed={chat.id}
            url={chat.avatarUrl}
            isGroup={chat.isGroup}
            size={inside ? 40 : 48}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="flex min-w-0 flex-1 items-center gap-1">
              <bdi dir={titleDir.dir} lang={titleDir.lang} className="min-w-0 truncate text-left text-[15px] leading-6 font-semibold text-ink">
                {chat.title}
              </bdi>
              {chat.isOfficial && <Official size={15} />}
            </span>
            {named && chat.community && (
              <bdi className="max-w-[38%] shrink-0 truncate text-[12px] text-ink3">{chat.community.title}</bdi>
            )}
            <time
              dateTime={chat.lastActivityAt}
              className={cn(
                'travel shrink-0 text-[12px] tabular-nums group-focus-within/row:-translate-x-6 group-hover/row:-translate-x-6',
                (chat.unreadCount > 0 || chat.markedUnread) && !chat.isMuted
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
                {typing.people.length > 1
                  ? `${typing.people.length} people are `
                  : chat.isGroup && typing.participantName
                  ? `${firstName(typing.participantName)} is `
                  : ''}
                {typing.state === 'recording' ? 'recording…' : 'typing…'}
              </span>
            ) : (
              <>
                {draft ? (
                  <span className="shrink-0 text-green-text">Draft:</span>
                ) : (
                  last?.fromMe &&
                  !last.deleted && last.kind !== 'system' && <Ticks status={last.status} className="shrink-0 text-ink3" />
                )}
                {sender && textDir.dir === 'ltr' && <bdi className="-me-0.5 max-w-[45%] shrink-0 truncate">{sender}</bdi>}
                {/* Its own box with its own direction: cut off at its end, not its start */}
                <span className="flex min-w-0 flex-1">
                  <span
                    dir={textDir.dir}
                    lang={textDir.lang}
                    // Cut at a word: an ellipsis would take the start off an English word at the end of an Arabic line
                    className={cn('min-w-0', textDir.dir === 'rtl' ? 'line-clamp-1 leading-5 break-words' : 'truncate', last?.deleted && !draft && 'italic')}
                  >
                    {sender && textDir.dir === 'rtl' && <bdi>{sender}</bdi>}
                    {text}
                  </span>
                </span>
              </>
            )}
            {moved && (
              <span title="You moved this chat here" className="shrink-0 text-ink3">
                <ArrowUpDown size={14} strokeWidth={1.75} role="img" aria-label="Moved by you" />
              </span>
            )}
            {chat.isMuted && (
              <BellOff size={14} strokeWidth={1.75} aria-label="Muted" className="shrink-0 text-ink3" />
            )}
            {chat.isPinned && (
              <Pin size={14} strokeWidth={1.75} aria-label="Pinned" className="shrink-0 text-ink3" />
            )}
            <Count value={chat.unreadCount} marked={chat.markedUnread} quiet={chat.isMuted} />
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
          'row-more focus-ring-in absolute top-3 right-4 flex h-6 w-6 items-center justify-center rounded-full text-ink2 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:text-ink',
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

      <ChatMenu chat={chat} at={menuAt} moved={moved} onClose={closeMenu} />
    </div>
  );
});
