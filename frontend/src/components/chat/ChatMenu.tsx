import {
  Archive,
  ArchiveRestore,
  Ban,
  Bell,
  BellOff,
  CheckCheck,
  Copy,
  Eraser,
  FolderDown,
  Gauge,
  Heart,
  HeartOff,
  Info,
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
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { MenuChoice, MenuLine, SubMenu } from '@/components/ui/SubMenu';
import { copyText } from '@/lib/copy';
import { saveChat } from '@/lib/saveChat';
import { useLannerStore, VOICE_SPEEDS } from '@/store/useLannerStore';
import type { ChatSummary } from '@/transport';

const HOUR = 60 * 60 * 1000;
const MUTES: Array<[string, number | null]> = [
  ['8 hours', 8 * HOUR],
  ['1 week', 7 * 24 * HOUR],
  ['Always', null],
];

interface ChatMenuProps {
  chat: ChatSummary;
  at: MenuPoint | null;
  onClose: () => void;
  /** From the top of the open chat: with what is only possible there. */
  inChat?: boolean;
  /** Opens the chat, to show its details. */
  onOpen?: (chatId: string) => void;
}

/** Everything that can be done with a chat: right click in the list, or the dots at the top of it. */
export function ChatMenu({ chat, at, onClose, ...rest }: ChatMenuProps) {
  return (
    <Menu at={at} label={`Options for ${chat.title}`} onClose={onClose}>
      <Items chat={chat} onClose={onClose} {...rest} />
    </Menu>
  );
}

function Items({ chat, onClose, inChat, onOpen }: Omit<ChatMenuProps, 'at'>) {
  const s = useLannerStore.getState();
  const allLabels = useLannerStore((state) => state.chatTags.labels);
  const { id, title } = chat;
  const person = !chat.isGroup && !chat.isSelfChat;
  const unread = chat.unreadCount > 0 || chat.markedUnread;
  const labels = chat.labels ?? [];
  const act = (action: () => unknown) => () => {
    onClose();
    void action();
  };

  const block = async () => {
    await s.updateChat(id, { isBlocked: !chat.isBlocked });
    // In the open chat the bar at the bottom says it, with the way back
    if (useLannerStore.getState().activeChatId === id) return;
    s.showNotice(`${title} ${chat.isBlocked ? 'unblocked' : 'blocked'}`, () =>
      void s.updateChat(id, { isBlocked: Boolean(chat.isBlocked) }),
    );
  };

  return (
    <>
      {inChat && (
        <>
          <MenuItem icon={ListChecks} onSelect={act(() => s.setSelected([]))}>
            Select messages
          </MenuItem>
          <SubMenu icon={FolderDown} label="Save a copy">
            <MenuChoice one on={false} onSelect={act(() => saveChat(id, 'html'))}>
              To read (HTML)
            </MenuChoice>
            <MenuChoice one on={false} onSelect={act(() => saveChat(id, 'json'))}>
              As data (JSON)
            </MenuChoice>
          </SubMenu>
          <MenuLine />
        </>
      )}
      {unread ? (
        <MenuItem icon={CheckCheck} onSelect={act(() => s.markChatRead(id))}>
          Mark as read
        </MenuItem>
      ) : (
        !inChat && (
          <MenuItem icon={MessageCircle} onSelect={act(() => s.updateChat(id, { markedUnread: true }))}>
            Mark as unread
          </MenuItem>
        )
      )}
      {!chat.isArchived && (
        <MenuItem icon={chat.isPinned ? PinOff : Pin} onSelect={act(() => s.togglePin(id))}>
          {chat.isPinned ? 'Unpin' : 'Pin to the top'}
        </MenuItem>
      )}
      <MenuItem
        icon={chat.isFavorite ? HeartOff : Heart}
        onSelect={act(() => s.updateChat(id, { isFavorite: !chat.isFavorite }))}
      >
        {chat.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
      </MenuItem>
      <MenuItem icon={chat.isArchived ? ArchiveRestore : Archive} onSelect={act(() => s.toggleArchive(id))}>
        {chat.isArchived ? 'Move back to chats' : 'Archive'}
      </MenuItem>
      {chat.isMuted ? (
        <MenuItem icon={Bell} onSelect={act(() => s.toggleMute(id))}>
          Unmute
        </MenuItem>
      ) : (
        <SubMenu icon={BellOff} label="Mute">
          {MUTES.map(([name, ms]) => (
            <MenuChoice
              key={name}
              one
              on={false}
              onSelect={act(() => s.toggleMute(id, ms ? new Date(Date.now() + ms).toISOString() : undefined))}
            >
              {name}
            </MenuChoice>
          ))}
        </SubMenu>
      )}
      <SubMenu icon={Gauge} label="Voice message speed">
        <MenuChoice one on={!chat.voiceSpeed} onSelect={act(() => s.updateChat(id, { voiceSpeed: null }))}>
          The usual one
        </MenuChoice>
        {VOICE_SPEEDS.map((speed) => (
          <MenuChoice
            key={speed}
            one
            on={chat.voiceSpeed === speed}
            onSelect={act(() => s.updateChat(id, { voiceSpeed: speed }))}
          >
            {speed}×
          </MenuChoice>
        ))}
      </SubMenu>
      <SubMenu icon={Tag} label="Labels">
        {allLabels.map((label) => (
          <MenuChoice
            key={label}
            on={labels.includes(label)}
            onSelect={() =>
              void s.updateChat(id, {
                labels: labels.includes(label) ? labels.filter((l) => l !== label) : [...labels, label],
              })
            }
          >
            {label}
          </MenuChoice>
        ))}
        <MenuItem
          icon={Plus}
          onSelect={act(() =>
            s.ask({
              title: 'New label',
              text: 'Labels are only for you and stay on this computer. Each one gets its own button above the chats.',
              field: 'Name of the label',
              action: `Add to ${title}`,
              run: (name) => s.updateChat(id, { labels: [...new Set([...labels, name])] }),
            }),
          )}
        >
          New label…
        </MenuItem>
      </SubMenu>
      <MenuLine />
      {person && (
        <MenuItem
          icon={Copy}
          onSelect={act(async () => {
            const number = await s.getPhoneNumber(id);
            if (number) copyText(number, 'Number copied');
            else s.showNotice('This number isn’t known');
          })}
        >
          Copy number
        </MenuItem>
      )}
      {!inChat && (
        <MenuItem
          icon={Info}
          onSelect={act(() => {
            onOpen?.(id);
            s.setRightDrawer('info');
          })}
        >
          Details
        </MenuItem>
      )}
      {inChat && (
        <MenuItem icon={X} onSelect={act(s.closeChat)}>
          Close chat
        </MenuItem>
      )}
      <MenuLine />
      {person && (
        <MenuItem icon={Ban} danger={!chat.isBlocked} onSelect={act(block)}>
          {chat.isBlocked ? 'Unblock' : 'Block'}
        </MenuItem>
      )}
      <MenuItem
        icon={Eraser}
        danger
        onSelect={act(() =>
          s.ask({
            title: `Clear the chat with ${title}?`,
            text: 'All its messages go away for you, and can’t be brought back. Others keep theirs.',
            action: 'Clear chat',
            danger: true,
            run: async () => {
              await s.clearChat(id);
              s.showNotice('Chat cleared');
            },
          }),
        )}
      >
        Clear chat
      </MenuItem>
      {chat.isGroup && !chat.hasLeft ? (
        <MenuItem
          icon={LogOut}
          danger
          onSelect={act(() =>
            s.ask({
              title: `Leave ${title}?`,
              text: 'You get no new messages from this group. What was written stays here. To come back, somebody has to add you.',
              action: 'Leave group',
              danger: true,
              run: () => s.leaveGroup(id),
            }),
          )}
        >
          Leave group
        </MenuItem>
      ) : (
        <MenuItem
          icon={Trash2}
          danger
          onSelect={act(() =>
            s.ask({
              title: `Delete the chat with ${title}?`,
              text: 'The chat and its messages go away for you, and can’t be brought back.',
              action: 'Delete chat',
              danger: true,
              run: async () => {
                await s.deleteChat(id);
                s.showNotice('Chat deleted');
              },
            }),
          )}
        >
          Delete chat
        </MenuItem>
      )}
    </>
  );
}
