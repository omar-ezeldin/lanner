import { ArrowLeft, EllipsisVertical, Info, Phone, Search, Video } from 'lucide-react';
import { Official } from '@/components/ui/Official';
import { AnimatePresence } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { PinnedBar } from '@/components/chat/Bars';
import { ChatMenu } from '@/components/chat/ChatMenu';
import { Avatar } from '@/components/ui/Avatar';
import { IconButton } from '@/components/ui/IconButton';
import { pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { focusMessageBox } from '@/lib/focus';
import { firstName, formatLastSeen, isNumber } from '@/lib/format';
import { shortNames } from '@/lib/reactions';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatDetails, ChatSummary, MessageRecord } from '@/transport';

export const HEADER_HEIGHT = 60;

interface HeaderProps {
  chat: ChatSummary;
  details?: ChatDetails;
  pinned?: MessageRecord;
  onBack: () => void;
  onJumpToMessage: (messageId: string) => void;
}

export function Header({ chat, details, pinned, onBack, onJumpToMessage }: HeaderProps) {
  const pinMessage = useLannerStore((s) => s.pinMessage);
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const inCall = useLannerStore((s) => s.call !== null);
  const startCall = useLannerStore((s) => s.startCall);
  const call = (video: boolean) => {
    void startCall(chat.id, video);
    focusMessageBox();
  };
  const typing = useLannerStore((s) => s.typingByChat[chat.id]);
  const infoOpen = useLannerStore((s) => s.rightDrawer !== null && s.rightDrawer !== 'person' && s.rightDrawer !== 'search');
  const searchOpen = useLannerStore((s) => s.rightDrawer === 'search');
  const setRightDrawer = useLannerStore((s) => s.setRightDrawer);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyF') {
        e.preventDefault();
        useLannerStore.getState().setRightDrawer('search');
        const box = document.querySelector<HTMLInputElement>('#lanner-chat-search');
        box?.focus({ preventScroll: true });
        box?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  let status: string;
  let live = false;
  if (typing) {
    live = true;
    const several = typing.people.length > 1;
    const who = !chat.isGroup ? '' : several ? `${shortNames(typing.people.map((p) => p.name ?? ''))} are ` : typing.participantName ? `${typing.participantName} is ` : '';
    status = several ? `${who}typing…` : `${who}${typing.state === 'recording' ? 'recording a voice message…' : 'typing…'}`;
  } else if (chat.isSelfChat) status = 'Message yourself';
  else if (chat.isOfficial) status = 'Official account';
  else if (chat.isGroup) {
    const people =
      details?.participants.map((p) => (p.id === 'me' ? 'You' : firstName(p.displayName))).join(', ') ??
      'Group';
    status = chat.community ? `${chat.community.title} · ${people}` : people;
  } else if (chat.presence === 'online') status = 'online';
  else if (chat.lastSeenAt) status = formatLastSeen(chat.lastSeenAt);
  // Not known: their number says more than "offline"
  else status = isNumber(chat.title) ? '' : (details?.phoneNumber ?? '');

  return (
    <header className="absolute inset-x-0 top-0 z-30">
      <div
        data-flip="box"
        className="relative z-10 flex items-center gap-1 border-b border-line bg-panel ps-2 pe-3"
        style={{ height: HEADER_HEIGHT }}
      >
        <IconButton label="Back to chats" onClick={onBack} className="min-[761px]:hidden">
          <ArrowLeft size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <button
          type="button"
          onClick={() => setRightDrawer(infoOpen ? null : 'info')}
          aria-label={`${chat.title}, ${status}. ${infoOpen ? 'Close' : 'Open'} the details`}
          className="focus-ring-in flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 text-start"
        >
          <Avatar
            name={chat.title}
            seed={chat.id}
            url={chat.avatarUrl}
            isGroup={chat.isGroup}
            size={40}
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <bdi className="block truncate text-left text-[15px] leading-5 font-semibold text-ink">{chat.title}</bdi>
              {chat.isOfficial && <Official />}
            </span>
            <span
              key={live ? 'live' : 'rest'}
              className={`content-in block truncate text-[12px] leading-4 ${live ? 'text-green-text' : 'text-ink2'}`}
            >
              {status}
            </span>
          </span>
        </button>
        {!chat.isGroup && !chat.isSelfChat && !chat.isOfficial && !chat.isBlocked && (
          <>
            <IconButton label="Voice call" disabled={inCall} onClick={() => call(false)}>
              <Phone size={19} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
            <IconButton label="Video call" disabled={inCall} onClick={() => call(true)}>
              <Video size={21} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
          </>
        )}
        <IconButton
          label="Search in this chat (Ctrl F)"
          aria-expanded={searchOpen}
          on={searchOpen}
          onClick={() => {
            setRightDrawer(searchOpen ? null : 'search');
            if (searchOpen) focusMessageBox();
          }}
        >
          <Search size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <IconButton
          label={infoOpen ? 'Close the details' : 'Open the details'}
          // In a narrow window the name opens them
          className="max-[760px]:hidden"
          aria-expanded={infoOpen}
          on={infoOpen}
          onClick={() => {
            setRightDrawer(infoOpen ? null : 'info');
            focusMessageBox();
          }}
        >
          <Info size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <IconButton
          label="More for this chat"
          aria-haspopup="menu"
          aria-expanded={menuAt !== null}
          on={menuAt !== null}
          onClick={(e) => setMenuAt(menuAt ? null : pointBelow(e.currentTarget, e.detail === 0))}
        >
          <EllipsisVertical size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <ChatMenu chat={chat} at={menuAt} onClose={closeMenu} inChat />
        <AnimatePresence initial={false}>
          {pinned && (
            <PinnedBar
              key={chat.id}
              message={pinned}
              onJump={() => onJumpToMessage(pinned.id)}
              onUnpin={() => void pinMessage(chat.id, pinned.id, false)}
            />
          )}
        </AnimatePresence>
      </div>
    </header>
  );
}
