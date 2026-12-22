import {
  Copy,
  Download,
  Forward,
  Heart,
  HeartOff,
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
} from 'lucide-react';
import { useState } from 'react';
import { EmojiGrid } from '@/components/composer/EmojiGrid';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { MenuLine, SubMenu } from '@/components/ui/SubMenu';
import { copyPhoto, copyText, saveFile } from '@/lib/copy';
import { isFavoriteSticker, setFavoriteSticker, stickerFrom } from '@/lib/stickers';
import { canWriteIn, useLannerStore } from '@/store/useLannerStore';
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
 * remove it. "Copy" is one item that means what was pointed at. Who read it is
 * behind the ticks, drawing on a photo is in the viewer, and both info and the
 * star are in the bar that "Select" opens.
 */
function Items({ message, link, onClose }: { message: MessageRecord; link?: string; onClose: () => void }) {
  const s = useLannerStore.getState();
  const isGroup = useLannerStore((state) => state.chatDetailsById[message.chatId]?.isGroup ?? false);
  const isNotes = useLannerStore((state) => state.chatDetailsById[message.chatId]?.isSelfChat ?? false);
  const { chatId, id, fromMe, media } = message;
  const text = message.body || media?.caption || '';
  const sticker = media?.kind === 'sticker' ? stickerFrom(media) : undefined;
  const favorite = sticker && isFavoriteSticker(s.activeAccountId, sticker.url);
  const file = media?.fullUrl;
  const canWrite = canWriteIn(chatId);
  const act = (action: () => unknown) => () => {
    onClose();
    void action();
  };
  const remove = (scope: 'me' | 'everyone') =>
    act(() => {
      focusMessageBox();
      return s.deleteMessage(chatId, id, scope);
    });
  const copy: [string, () => unknown] | null = link
    ? ['Copy link', () => copyText(link, 'Link copied')]
    : media?.kind === 'image' && file
      ? ['Copy photo', () => copyPhoto(file)]
      : text && !sticker
        ? ['Copy', () => copyText(text)]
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
      {fromMe && message.kind === 'text' && canWrite && (
        <MenuItem icon={Pencil} onSelect={act(() => s.setComposerMode('edit', message))}>
          Edit
        </MenuItem>
      )}
      {copy && (
        <MenuItem icon={link ? Link2 : Copy} onSelect={act(copy[1])}>
          {copy[0]}
        </MenuItem>
      )}
      <MenuItem icon={Forward} onSelect={act(() => s.setForwarding([message]))}>
        Forward
      </MenuItem>
      {file && !sticker && (
        <MenuItem icon={Download} onSelect={act(() => saveFile(file, media?.fileName ?? 'photo'))}>
          Save
        </MenuItem>
      )}
      <MenuLine />
      {sticker ? (
        <MenuItem
          icon={favorite ? HeartOff : Heart}
          onSelect={act(() => {
            setFavoriteSticker(s.activeAccountId, sticker, !favorite);
            s.showNotice(favorite ? 'Removed from your favorite stickers' : 'Added to your favorite stickers');
          })}
        >
          {favorite ? 'Remove from favorites' : 'Add to favorites'}
        </MenuItem>
      ) : (
        <MenuItem icon={message.isStarred ? StarOff : Star} onSelect={act(() => s.starMessage(chatId, id, !message.isStarred))}>
          {message.isStarred ? 'Remove star' : 'Star'}
        </MenuItem>
      )}
      <MenuItem icon={message.isPinned ? PinOff : Pin} onSelect={act(() => s.pinMessage(chatId, id, !message.isPinned))}>
        {message.isPinned ? 'Unpin' : 'Pin'}
      </MenuItem>
      <MenuItem icon={ListChecks} onSelect={act(() => s.setSelected([id]))}>
        Select
      </MenuItem>
      <MenuLine />
      {fromMe && !isNotes ? (
        <SubMenu icon={Trash2} label="Delete" danger>
          <MenuItem icon={Trash2} danger onSelect={remove('me')}>
            For me
          </MenuItem>
          <MenuItem icon={Trash2} danger onSelect={remove('everyone')}>
            For everyone
          </MenuItem>
        </SubMenu>
      ) : (
        <MenuItem icon={Trash2} danger onSelect={remove('me')}>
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
