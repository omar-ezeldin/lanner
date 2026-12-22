import { ChevronDown, MessageCircle, Shield, ShieldOff, UserMinus } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { Menu, MenuItem, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatDetails, ChatParticipant } from '@/transport';

/** Somebody in the group. A click shows what can be done. */
export function Member({
  person,
  chat,
  onOpenChat,
}: {
  person: ChatParticipant;
  chat: ChatDetails;
  onOpenChat: (chatId: string) => void;
}) {
  const [at, setAt] = useState<MenuPoint | null>(null);
  const close = useCallback(() => setAt(null), []);
  const { setMember, startChat, showNotice, ask } = useLannerStore.getState();
  const me = person.id === 'me';
  const iAmAdmin = chat.participants.some((p) => p.id === 'me' && p.role === 'admin') && !chat.hasLeft;
  const admin = person.role === 'admin';
  const inside = (
    <>
      <Avatar name={person.displayName} seed={person.id} url={person.avatarUrl} size={36} />
      <bdi className="min-w-0 flex-1 truncate text-start text-[14px]">{me ? 'You' : person.displayName}</bdi>
      {admin && <span className="content-in text-[12px] text-ink2">Admin</span>}
    </>
  );
  if (me) return <li className="flex h-13 items-center gap-3 ps-3 pe-[42px]">{inside}</li>;

  const setRole = (role: 'admin' | 'member') => {
    close();
    setMember(chat.id, person.id, role).then(
      () =>
        showNotice(role === 'admin' ? `${person.displayName} is an admin now` : `${person.displayName} is no admin any more`, () =>
          void setMember(chat.id, person.id, admin ? 'admin' : 'member'),
        ),
      () => showNotice('Couldn’t change this. Try again.'),
    );
  };
  return (
    <li>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={`${person.displayName}${admin ? ', admin' : ''}. Options`}
        onClick={(e) => setAt(pointBelow(e.currentTarget, e.detail === 0))}
        onContextMenu={(e) => {
          e.preventDefault();
          setAt({ x: e.clientX, y: e.clientY });
        }}
        className="group/member focus-ring-in flex h-13 w-full items-center gap-3 rounded-xl px-3 hover:bg-hover"
      >
        {inside}
        <ChevronDown
          size={18}
          strokeWidth={1.75}
          aria-hidden="true"
          className="fade text-ink2 opacity-0 group-hover/member:opacity-100 group-focus-visible/member:opacity-100"
        />
      </button>
      <Menu at={at} label={`Options for ${person.displayName}`} onClose={close}>
        <MenuItem
          icon={MessageCircle}
          onSelect={() => {
            close();
            startChat({ contactId: person.id }).then(
              (id) => id && onOpenChat(id),
              () => showNotice('Couldn’t open this chat. Try again.'),
            );
          }}
        >
          Message
        </MenuItem>
        {iAmAdmin && (
          <>
            <MenuItem icon={admin ? ShieldOff : Shield} onSelect={() => setRole(admin ? 'member' : 'admin')}>
              {admin ? 'Dismiss as admin' : 'Make group admin'}
            </MenuItem>
            <MenuItem
              icon={UserMinus}
              danger
              onSelect={() => {
                close();
                ask({
                  title: `Remove ${person.displayName}?`,
                  text: `They get no new messages from ${chat.title}. You can add them again later.`,
                  action: 'Remove',
                  danger: true,
                  run: () => setMember(chat.id, person.id, null),
                });
              }}
            >
              Remove from group
            </MenuItem>
          </>
        )}
      </Menu>
    </li>
  );
}
