import { Brush, Copy, Download, Forward, Pencil, Plus, Reply, Star, StarOff, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { EmojiGrid } from '@/components/composer/EmojiGrid';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { useLannerStore } from '@/store/useLannerStore';
import type { MessageRecord } from '@/transport';

const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

interface MessageMenuProps {
  message: MessageRecord;
  at: MenuPoint | null;
  /** Only the reactions: opened from the smile. */
  reactOnly: boolean;
  onClose: () => void;
}

export function MessageMenu({ message, at, reactOnly, onClose }: MessageMenuProps) {
  const toggleReaction = useLannerStore((s) => s.toggleReaction);
  const starMessage = useLannerStore((s) => s.starMessage);
  const deleteMessage = useLannerStore((s) => s.deleteMessage);
  const setComposerMode = useLannerStore((s) => s.setComposerMode);
  const showNotice = useLannerStore((s) => s.showNotice);

  const text = message.body || message.media?.caption || '';
  const file = message.media?.fullUrl;
  const photo = message.media?.kind === 'image' ? message.media : undefined;
  const setForwarding = useLannerStore((s) => s.setForwarding);
  const setEditingPhoto = useLannerStore((s) => s.setEditingPhoto);
  const mine = message.reactions.find((r) => r.fromMe)?.emoji;
  const react = (emoji: string) => {
    onClose();
    void toggleReaction(message.chatId, message.id, emoji);
  };

  return (
    <Menu at={at} label={reactOnly ? 'React' : 'Message options'} onClose={onClose}>
      <Reactions mine={mine} startOpen={false} onReact={react} />
      {!reactOnly && (
        <div className="mt-1 border-t border-line pt-1">
          <MenuItem
            icon={Reply}
            hint="double click"
            onSelect={() => {
              onClose();
              setComposerMode('reply', message);
            }}
          >
            Reply
          </MenuItem>
          {text && (
            <MenuItem
              icon={Copy}
              onSelect={() => {
                onClose();
                navigator.clipboard
                  ?.writeText(text)
                  .then(() => showNotice('Copied'))
                  .catch(() => showNotice('The browser didn’t allow copying'));
                focusMessageBox();
              }}
            >
              Copy
            </MenuItem>
          )}
          <MenuItem
            icon={Forward}
            onSelect={() => {
              onClose();
              setForwarding([message]);
            }}
          >
            Forward
          </MenuItem>
          {photo && (
            <MenuItem
              icon={Brush}
              onSelect={() => {
                onClose();
                setEditingPhoto({
                  mediaId: photo.mediaId,
                  chatId: message.chatId,
                  url: photo.fullUrl ?? photo.thumbUrl ?? '',
                  mimeType: photo.mimeType,
                  fileName: photo.fileName ?? 'photo.jpg',
                  sizeBytes: photo.sizeBytes,
                });
              }}
            >
              Draw on it and send
            </MenuItem>
          )}
          {file && (
            <MenuItem
              icon={Download}
              onSelect={() => {
                onClose();
                const link = document.createElement('a');
                link.href = file;
                link.download = message.media?.fileName ?? 'photo';
                link.click();
              }}
            >
              Save to this computer
            </MenuItem>
          )}
          {message.fromMe && message.kind === 'text' && (
            <MenuItem
              icon={Pencil}
              onSelect={() => {
                onClose();
                setComposerMode('edit', message);
              }}
            >
              Edit
            </MenuItem>
          )}
          <MenuItem
            icon={message.isStarred ? StarOff : Star}
            onSelect={() => {
              onClose();
              void starMessage(message.chatId, message.id, !message.isStarred);
            }}
          >
            {message.isStarred ? 'Remove star' : 'Star'}
          </MenuItem>
          {message.fromMe && (
            <MenuItem
              icon={Trash2}
              danger
              onSelect={() => {
                onClose();
                void deleteMessage(message.chatId, message.id, 'everyone');
                focusMessageBox();
              }}
            >
              Delete for everyone
            </MenuItem>
          )}
        </div>
      )}
    </Menu>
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
