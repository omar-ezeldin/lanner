import {
  Brush,
  Copy,
  Download,
  Forward,
  Heart,
  HeartOff,
  ImageIcon,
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
} from 'lucide-react';
import { useState } from 'react';
import { EmojiGrid } from '@/components/composer/EmojiGrid';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { MenuLine } from '@/components/ui/SubMenu';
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

const LINK = /https?:\/\/[^\s<>)"']+/gi;

function Items({ message, link, onClose }: { message: MessageRecord; link?: string; onClose: () => void }) {
  const s = useLannerStore.getState();
  const isGroup = useLannerStore((state) => state.chatDetailsById[message.chatId]?.isGroup ?? false);
  const { chatId, id, fromMe, media } = message;
  const text = message.body || media?.caption || '';
  const links = text.match(LINK) ?? [];
  // The one under the pointer, or the only one there is
  const url = link ?? (links.length === 1 ? links[0] : undefined);
  const photo = media?.kind === 'image' ? media : undefined;
  const sticker = media?.kind === 'sticker' ? stickerFrom(media) : undefined;
  const favorite = sticker && isFavoriteSticker(s.activeAccountId, sticker.url);
  const file = media?.fullUrl;
  const canWrite = canWriteIn(chatId);
  const act = (action: () => unknown) => () => {
    onClose();
    void action();
  };
  return (
    <div className="mt-1 border-t border-line pt-1">
      {canWrite && (
        <MenuItem icon={Reply} hint="double click" onSelect={act(() => s.setComposerMode('reply', message))}>
          Reply
        </MenuItem>
      )}
      {isGroup && !fromMe && (
        <MenuItem icon={ReplyAll} onSelect={act(() => s.replyPrivately(message))}>
          Reply privately
        </MenuItem>
      )}
      <MenuItem icon={Forward} onSelect={act(() => s.setForwarding([message]))}>
        Forward
      </MenuItem>
      {fromMe && message.kind === 'text' && canWrite && (
        <MenuItem icon={Pencil} onSelect={act(() => s.setComposerMode('edit', message))}>
          Edit
        </MenuItem>
      )}
      {text && !sticker && (
        <MenuItem icon={Copy} onSelect={act(() => copyText(text))}>
          Copy
        </MenuItem>
      )}
      {url && (
        <MenuItem icon={Link2} onSelect={act(() => copyText(url, 'Link copied'))}>
          Copy link
        </MenuItem>
      )}
      {photo && file && (
        <>
          <MenuItem icon={ImageIcon} onSelect={act(() => copyPhoto(file))}>
            Copy photo
          </MenuItem>
          <MenuItem
            icon={Brush}
            onSelect={act(() =>
              s.setEditingPhoto({
                mediaId: photo.mediaId,
                chatId,
                url: file,
                mimeType: photo.mimeType,
                fileName: photo.fileName ?? 'photo.jpg',
                sizeBytes: photo.sizeBytes,
              }),
            )}
          >
            Draw on it and send
          </MenuItem>
        </>
      )}
      {sticker && (
        <MenuItem
          icon={favorite ? HeartOff : Heart}
          onSelect={act(() => {
            setFavoriteSticker(s.activeAccountId, sticker, !favorite);
            s.showNotice(favorite ? 'Removed from your favorite stickers' : 'Added to your favorite stickers');
          })}
        >
          {favorite ? 'Remove from favorites' : 'Add to favorites'}
        </MenuItem>
      )}
      {file && (
        <MenuItem icon={Download} onSelect={act(() => saveFile(file, media?.fileName ?? 'photo'))}>
          Save to this computer
        </MenuItem>
      )}
      <MenuLine />
      <MenuItem icon={message.isStarred ? StarOff : Star} onSelect={act(() => s.starMessage(chatId, id, !message.isStarred))}>
        {message.isStarred ? 'Remove star' : 'Star'}
      </MenuItem>
      <MenuItem icon={message.isPinned ? PinOff : Pin} onSelect={act(() => s.pinMessage(chatId, id, !message.isPinned))}>
        {message.isPinned ? 'Unpin' : 'Pin'}
      </MenuItem>
      <MenuItem icon={ListChecks} onSelect={act(() => s.setSelected([id]))}>
        Select
      </MenuItem>
      {fromMe && (
        <MenuItem icon={Info} onSelect={act(() => s.setInfoFor(message))}>
          Info
        </MenuItem>
      )}
      <MenuLine />
      <MenuItem
        icon={Trash2}
        danger
        onSelect={act(() => {
          focusMessageBox();
          return s.deleteMessage(chatId, id, 'me');
        })}
      >
        Delete for me
      </MenuItem>
      {fromMe && (
        <MenuItem
          icon={Trash2}
          danger
          onSelect={act(() => {
            focusMessageBox();
            return s.deleteMessage(chatId, id, 'everyone');
          })}
        >
          Delete for everyone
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
