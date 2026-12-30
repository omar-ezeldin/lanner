import {
  Copy,
  Download,
  Forward,
  Heart,
  Info,
  Link2,
  ListChecks,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Reply,
  ReplyAll,
  Star,
  StarOff,
  Trash2,
  ExternalLink,
} from 'lucide-react';
import { useState } from 'react';
import { EmojiGrid } from '@/components/composer/EmojiGrid';
import { Menu, MenuItem, MenuItemTwice, type MenuPoint } from '@/components/ui/Menu';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { MenuLine } from '@/components/ui/SubMenu';
import { copyPhoto, copyText, openFile, saveFile } from '@/lib/copy';
import { isPdf } from '@/lib/pdf';
import { canOpen } from '@/lib/openable';
import { stickerShown } from '@/components/chat/Clip';
import { canDeleteForEveryone, canEdit, canWriteIn, useLannerStore } from '@/store/useLannerStore';
import type { MessageRecord } from '@/transport';

const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

interface MessageMenuProps {
  message: MessageRecord;
  at: MenuPoint | null;
  /** Only the reactions: opened from the smile. */
  reactOnly: boolean;
  /** The link under the pointer. */
  link?: string;
  onClose: () => void;
}

export function MessageMenu({ message, at, reactOnly, link, onClose }: MessageMenuProps) {
  const toggleReaction = useLannerStore((s) => s.toggleReaction);
  const mine = message.reactions.find((r) => r.fromMe)?.emoji;
  return (
    <Menu at={at} label={reactOnly ? 'React' : 'Message options'} onClose={onClose}>
      <Reactions
        mine={mine}
        startOpen={false}
        onReact={(emoji) => {
          onClose();
          void toggleReaction(message.chatId, message.id, emoji);
        }}
      />
      {!reactOnly && <Items message={message} link={link} onClose={onClose} />}
    </Menu>
  );
}

/**
 * At most nine, in the order they are needed: answer it, take it along, keep it,
 * remove it. "Copy" is one item that means what was pointed at. Info on
 * somebody else's message is behind its time, drawing on a photo is in the viewer, and both info and the
 * star are in the bar that "Select" opens.
 */
function Items({ message, link, onClose }: { message: MessageRecord; link?: string; onClose: () => void }) {
  const s = useLannerStore.getState();
  const isGroup = useLannerStore((state) => state.chatDetailsById[message.chatId]?.isGroup ?? false);
  const isNotes = useLannerStore((state) => state.chatDetailsById[message.chatId]?.isSelfChat ?? false);
  const { chatId, id, fromMe, media } = message;
  // Not here: there is nothing to copy, pass on or save
  const once = Boolean(message.viewOnce);
  const text = once ? '' : message.body || media?.caption || '';
  const sticker = media?.kind === 'sticker';
  const file = once ? undefined : media?.fullUrl;
  const canWrite = canWriteIn(chatId);
  const act = (action: () => unknown) => () => {
    onClose();
    void action();
  };
  // The likely one; your own message only for you is in the bar that "Select" opens
  const forEveryone = !isNotes && canDeleteForEveryone(message);
  const copy: [string, () => unknown] | null = link
    ? ['Copy link', () => copyText(link, 'Link copied')]
    : media?.kind === 'image' && file
      ? ['Copy photo', () => copyPhoto(file)]
      : text && !sticker
        ? [media ? 'Copy caption' : 'Copy', () => copyText(text)]
        : null;
  return (
    <div className="mt-1 border-t border-line pt-1">
      {canWrite && (
        <MenuItem icon={Reply} onSelect={act(() => s.setComposerMode('reply', message))}>
          Reply
        </MenuItem>
      )}
      {isGroup && !fromMe && (
        <MenuItem icon={ReplyAll} onSelect={act(() => s.replyPrivately(message))}>
          Reply privately
        </MenuItem>
      )}
      {canWrite && canEdit(message) && (
        <MenuItem icon={Pencil} onSelect={act(() => s.setComposerMode('edit', message))}>
          {media ? 'Edit caption' : 'Edit'}
        </MenuItem>
      )}
      {copy && (
        <MenuItem icon={link ? Link2 : Copy} onSelect={act(copy[1])}>
          {copy[0]}
        </MenuItem>
      )}
      {!once && (
        <MenuItem icon={Forward} onSelect={act(() => s.setForwarding([message]))}>
          Forward
        </MenuItem>
      )}
      {file && !sticker && s.opensFiles && canOpen(media?.fileName, media?.mimeType) && (
        <MenuItem icon={ExternalLink} onSelect={act(() => openFile(file, media?.fileName ?? ''))}>
          {media?.kind === 'document' && !isPdf(media.fileName, media.mimeType) ? 'Open' : 'Open in another program'}
        </MenuItem>
      )}
      {file && !sticker && (
        <MenuItem icon={Download} onSelect={act(() => saveFile(file, media?.fileName ?? 'photo'))}>
          Save
        </MenuItem>
      )}
      <MenuLine />
      {sticker ? (
        <MenuItem icon={Heart} onSelect={act(() => s.setStickerCard(stickerShown(message)))}>
          Name and save
        </MenuItem>
      ) : (
        <MenuItem icon={message.isStarred ? StarOff : Star} onSelect={act(() => s.starMessage(chatId, id, !message.isStarred))}>
          {message.isStarred ? 'Remove star' : 'Star'}
        </MenuItem>
      )}
      <MenuItem icon={message.isPinned ? PinOff : Pin} onSelect={act(() => s.pinMessage(chatId, id, !message.isPinned))}>
        {message.isPinned ? 'Unpin' : 'Pin'}
      </MenuItem>
      {fromMe && !isNotes && (
        <MenuItem icon={Info} onSelect={act(() => s.setInfoFor(message))}>
          Message info
        </MenuItem>
      )}
      <MenuItem icon={ListChecks} onSelect={act(() => s.setSelected([id]))}>
        Select
      </MenuItem>
      <MenuLine />
      {forEveryone ? (
        <MenuItemTwice
          icon={Trash2}
          ask="Sure? Click again"
          onSelect={act(() => {
            focusMessageBox();
            return s.deleteMessage(chatId, id, 'everyone');
          })}
        >
          Delete for everyone
        </MenuItemTwice>
      ) : (
        <MenuItem
          icon={Trash2}
          danger
          onSelect={act(() => {
            focusMessageBox();
            return s.deleteMessage(chatId, id, 'me');
          })}
        >
          {isNotes ? 'Delete' : 'Delete for me'}
        </MenuItem>
      )}
    </div>
  );
}

function Reactions({
  mine,
  startOpen,
  onReact,
}: {
  mine?: string;
  startOpen: boolean;
  onReact: (emoji: string) => void;
}) {
  const [all, setAll] = useState(startOpen);
  if (all) return <EmojiGrid onPick={onReact} />;
  return (
    <div className="flex items-center">
      {QUICK.map((emoji, i) => (
        <button
          key={emoji}
          type="button"
          role="menuitemcheckbox"
          aria-checked={mine === emoji}
          aria-label={`React with ${emoji}`}
          style={{ '--i': i } as React.CSSProperties}
          onClick={() => onReact(emoji)}
          className={cn(
            'toolbar-emoji press flex h-10 w-10 items-center justify-center rounded-full text-[22px] leading-none outline-none hover:bg-hover focus-visible:bg-hover',
            mine === emoji && 'bg-green-soft',
          )}
        >
          {emoji}
        </button>
      ))}
      <button
        type="button"
        role="menuitem"
        aria-label="More reactions"
        title="More reactions"
        onClick={() => setAll(true)}
        className="press flex h-10 w-10 items-center justify-center rounded-full text-ink2 outline-none hover:bg-hover focus-visible:bg-hover"
      >
        <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}
