import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  CheckCheck,
  ListChecks,
  LogOut,
  MessageCircle,
  Pin,
  PinOff,
  Plus,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { MovedItem } from '@/components/sidebar/MovedItem';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { MenuChoice, MenuLine, SubMenu } from '@/components/ui/SubMenu';
import { askLeaveOrDelete, askNewLabel, canLeave } from '@/lib/chatActions';
import { NOT_DONE, useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary } from '@/transport';

const HOUR = 60 * 60 * 1000;
const MUTES: Array<[string, number | null]> = [
  ['For 8 hours', 8 * HOUR],
  ['For 1 week', 7 * 24 * HOUR],
  ['Always', null],
];

interface ChatMenuProps {
  chat: ChatSummary;
  at: MenuPoint | null;
  onClose: () => void;
  /** Stands where it was put by hand. */
  moved?: boolean;
  /** From the top of the open chat: about what is in it, not about its place in the list. */
  inChat?: boolean;
}

/**
 * What is done with a chat most days: right click in the list, or the dots at
 * its top. The rules are in docs/design-system.md, "Menus". The rest is in the
 * details, which a click on the chat's name opens.
 */
export function ChatMenu({ chat, at, onClose, moved = false, inChat }: ChatMenuProps) {
  const act = (action: () => unknown) => () => {
    onClose();
    void action();
  };
  return (
    <Menu at={at} label={`Options for ${chat.title}`} onClose={onClose}>
      {inChat ? <OpenChat chat={chat} act={act} /> : <InList chat={chat} act={act} moved={moved} onClose={onClose} />}
    </Menu>
  );
}

interface ItemsProps {
  chat: ChatSummary;
  /** Closes the menu, then does it. */
  act: (action: () => unknown) => () => void;
}

function InList({ chat, act, moved, onClose }: ItemsProps & { moved: boolean; onClose: () => void }) {
  const s = useLannerStore.getState();
  const { id } = chat;
  const unread = chat.unreadCount > 0 || chat.markedUnread;
  return (
    <>
      <MenuItem
        icon={unread ? CheckCheck : MessageCircle}
        onSelect={act(() => (unread ? s.markChatRead(id) : s.updateChat(id, { markedUnread: true }).catch(() => s.showNotice(NOT_DONE))))}
      >
        {unread ? 'Mark as read' : 'Mark as unread'}
      </MenuItem>
      {!chat.isArchived && (
        <MenuItem icon={chat.isPinned ? PinOff : Pin} onSelect={act(() => s.togglePin(id))}>
          {chat.isPinned ? 'Unpin' : 'Pin'}
        </MenuItem>
      )}
      {(moved || (!chat.isPinned && !chat.isArchived)) && (
        <MovedItem rowId={id} time={Date.parse(chat.lastActivityAt) || 0} moved={moved} onClose={onClose} />
      )}
      <MuteItem chat={chat} act={act} />
      <ArchiveItem chat={chat} act={act} />
      <SubMenu icon={Tag} label="Labels">
        <LabelChoices chat={chat} act={act} />
      </SubMenu>
      <MenuLine />
      <MenuItem icon={canLeave(chat) ? LogOut : Trash2} danger onSelect={act(() => askLeaveOrDelete(chat))}>
        {canLeave(chat) ? 'Leave group…' : 'Delete chat…'}
      </MenuItem>
    </>
  );
}

function OpenChat({ chat, act }: ItemsProps) {
  const s = useLannerStore.getState();
  return (
    <>
      <MenuItem icon={ListChecks} onSelect={act(() => s.setSelected([]))}>
        Select messages
      </MenuItem>
      <MuteItem chat={chat} act={act} />
      <ArchiveItem chat={chat} act={act} />
      <MenuLine />
      <MenuItem icon={X} onSelect={act(s.closeChat)}>
        Close chat
      </MenuItem>
    </>
  );
}

function MuteItem({ chat, act }: ItemsProps) {
  const { toggleMute } = useLannerStore.getState();
  if (chat.isMuted) {
    return (
      <MenuItem icon={Bell} onSelect={act(() => toggleMute(chat.id))}>
        Unmute
      </MenuItem>
    );
  }
  return (
    <SubMenu icon={BellOff} label="Mute">
      {MUTES.map(([name, ms]) => (
        <MenuChoice
          key={name}
          one
          on={false}
          onSelect={act(() => toggleMute(chat.id, ms ? new Date(Date.now() + ms).toISOString() : undefined))}
        >
          {name}
        </MenuChoice>
      ))}
    </SubMenu>
  );
}

function ArchiveItem({ chat, act }: ItemsProps) {
  const { toggleArchive } = useLannerStore.getState();
  return (
    <MenuItem icon={chat.isArchived ? ArchiveRestore : Archive} onSelect={act(() => toggleArchive(chat.id))}>
      {chat.isArchived ? 'Move back to chats' : 'Archive'}
    </MenuItem>
  );
}

/** Favorites is one more label: both end up as a button above the chats. */
export function LabelChoices({ chat, act }: ItemsProps) {
  const { updateChat } = useLannerStore.getState();
  const all = useLannerStore((s) => s.chatTags.labels);
  const mine = chat.labels ?? [];
  return (
    <>
      <MenuChoice on={Boolean(chat.isFavorite)} onSelect={() => void updateChat(chat.id, { isFavorite: !chat.isFavorite })}>
        Favorites
      </MenuChoice>
      {all.map((label) => (
        <MenuChoice
          key={label}
          on={mine.includes(label)}
          onSelect={() =>
            void updateChat(chat.id, {
              labels: mine.includes(label) ? mine.filter((l) => l !== label) : [...mine, label],
            })
          }
        >
          {label}
        </MenuChoice>
      ))}
      <MenuLine />
      <MenuItem icon={Plus} onSelect={act(() => askNewLabel(chat))}>
        New label…
      </MenuItem>
    </>
  );
}
