import { Archive, ArchiveRestore, Bell, BellOff, ChevronRight, FileText, FolderDown, Link2, Mic, X } from 'lucide-react';
import { useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { ArrowLeft } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuItem, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { cn } from '@/lib/cn';
import { downloadText } from '@/lib/download';
import { focusMessageBox } from '@/lib/focus';
import { formatBytes, formatCount, formatDuration, formatSidebarTime } from '@/lib/format';
import { useSlidePresence } from '@/motion/useSlidePresence';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatDetails, ChatSummary, MediaItem } from '@/transport';

const NOTHING: MediaItem[] = [];

/** About the open chat. Slides in from the right, the conversation makes room. */
export function Details({
  chat,
  details,
  onJumpToMessage,
}: {
  chat: ChatSummary;
  details?: ChatDetails;
  onJumpToMessage: (messageId: string) => void;
}) {
  const { ref, isPresent } = useSlidePresence<HTMLElement>('x');
  const page = useLannerStore((s) => s.rightDrawer);
  const setRightDrawer = useLannerStore((s) => s.setRightDrawer);
  const media = useLannerStore((s) => s.mediaByChat[chat.id] ?? NOTHING);
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);
  const toggleMute = useLannerStore((s) => s.toggleMute);
  const toggleArchive = useLannerStore((s) => s.toggleArchive);
  const exportChat = useLannerStore((s) => s.exportChat);
  const showNotice = useLannerStore((s) => s.showNotice);
  const [exportAt, setExportAt] = useState<MenuPoint | null>(null);

  const photos = media.filter((m) => m.kind === 'image' || m.kind === 'video');
  const close = () => {
    setRightDrawer(null);
    focusMessageBox();
  };
  const save = async (format: 'json' | 'html') => {
    setExportAt(null);
    try {
      const result = await exportChat(chat.id, format, true);
      if (!result) return;
      downloadText(result.exportContent, result.fileName, format === 'json' ? 'application/json' : 'text/html');
      showNotice(`Saved ${formatCount(result.messageCount)} messages to your downloads`);
    } catch {
      showNotice('Couldn’t save the chat. Try again.');
    }
  };

  return (
    <aside
      ref={ref}
      aria-label="Chat details"
      className={cn(
        'z-40 flex h-full w-[320px] shrink-0 flex-col border-s border-line bg-panel max-[1100px]:absolute max-[1100px]:inset-y-0 max-[1100px]:right-0 max-[1100px]:shadow-(--c-shadow) max-[760px]:w-full',
        isPresent ? 'relative overflow-hidden' : 'pointer-events-none absolute inset-y-0 right-0',
      )}
    >
      <header className="flex h-[60px] shrink-0 items-center gap-1 px-2.5">
        <IconButton label="Close the details (Esc)" onClick={close}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <h2 className="text-[15px] font-semibold">Details</h2>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">
        <div className="flex flex-col items-center px-4 pt-2 pb-5 text-center">
          <Avatar
            name={chat.title}
            seed={chat.id}
            url={chat.avatarUrl}
            isGroup={chat.isGroup}
            isSelfChat={chat.isSelfChat}
            size={112}
          />
          <h3 className="mt-3 text-[20px] leading-7 font-semibold">
            <bdi>{chat.title}</bdi>
          </h3>
          {details?.phoneNumber && (
            <p dir="ltr" className="text-[14px] text-ink2 tabular-nums select-text">
              {details.phoneNumber}
            </p>
          )}
          {details?.description && (
            <p dir="auto" className="mt-2 text-[14px] text-ink2">
              {details.description}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setRightDrawer('media')}
          className="focus-ring-in flex h-11 w-full items-center gap-2 rounded-xl px-3 text-start text-[14px] hover:bg-hover"
        >
          <span className="flex-1">Photos, files and links</span>
          <span className="text-ink2 tabular-nums">{formatCount(media.length)}</span>
          <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" className="text-ink3" />
        </button>
        {photos.length > 0 && (
          <div className="grid grid-cols-3 gap-1.5 px-3 pt-1 pb-3">
            {photos.slice(-3).map((item) => (
              <Photo key={item.mediaId} item={item} onOpen={setLightboxMediaId} />
            ))}
          </div>
        )}

        <Action
          icon={chat.isMuted ? Bell : BellOff}
          onClick={() => void toggleMute(chat.id)}
        >
          {chat.isMuted ? 'Unmute' : 'Mute'}
        </Action>
        <Action icon={FolderDown} onClick={(e) => setExportAt(pointBelow(e.currentTarget, e.detail === 0))}>
          Save a copy of this chat
        </Action>
        <Action icon={chat.isArchived ? ArchiveRestore : Archive} onClick={() => void toggleArchive(chat.id)}>
          {chat.isArchived ? 'Move back to chats' : 'Archive'}
        </Action>
        <Menu at={exportAt} label="Save a copy of this chat" onClose={() => setExportAt(null)}>
          <MenuItem icon={FileText} onSelect={() => void save('html')}>
            To read (HTML)
          </MenuItem>
          <MenuItem icon={FileText} onSelect={() => void save('json')}>
            As data (JSON)
          </MenuItem>
        </Menu>

        {chat.isGroup && details && (
          <>
            <h3 className="px-3 pt-5 pb-1 text-[12px] font-semibold text-green-text">
              {formatCount(details.participants.length)} members
            </h3>
            <ul>
              {details.participants.map((person) => (
                <li key={person.id} className="flex h-13 items-center gap-3 px-3">
                  <Avatar name={person.displayName} seed={person.id} url={person.avatarUrl} size={36} />
                  <bdi className="min-w-0 flex-1 truncate text-[14px]">
                    {person.id === 'me' ? 'You' : person.displayName}
                  </bdi>
                  {person.role === 'admin' && <span className="text-[12px] text-ink2">Admin</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <AnimatePresence initial={false}>
        {page === 'media' && (
          <Shared
            key="shared"
            media={media}
            onBack={() => setRightDrawer('info')}
            onOpenPhoto={setLightboxMediaId}
            onJumpToMessage={onJumpToMessage}
          />
        )}
      </AnimatePresence>
    </aside>
  );
}

function Action({
  icon: Icon,
  onClick,
  children,
}: {
  icon: typeof Bell;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="focus-ring-in flex h-11 w-full items-center gap-3.5 rounded-xl px-3 text-start text-[14px] hover:bg-hover"
    >
      <Icon size={19} strokeWidth={1.75} aria-hidden="true" className="text-ink2" />
      {children}
    </button>
  );
}

function Photo({ item, onOpen }: { item: MediaItem; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      data-photo-id={item.mediaId}
      onClick={() => onOpen(item.mediaId)}
      aria-label={`${item.kind === 'video' ? 'Open video' : 'Open photo'}${item.caption ? `: ${item.caption}` : ''}`}
      className="focus-ring press relative block aspect-square overflow-hidden rounded-lg bg-raised"
    >
      <img src={item.thumbUrl ?? item.url} alt="" draggable={false} className="h-full w-full object-cover" />
      {item.kind === 'video' && (
        <span className="absolute bottom-1 left-1 rounded-full bg-black/60 px-1.5 py-1 text-[11px] leading-none text-white tabular-nums">
          {item.gif ? 'GIF' : formatDuration(item.durationMs ?? 0)}
        </span>
      )}
    </button>
  );
}

function Shared({
  media,
  onBack,
  onOpenPhoto,
  onJumpToMessage,
}: {
  media: MediaItem[];
  onBack: () => void;
  onOpenPhoto: (id: string) => void;
  onJumpToMessage: (messageId: string) => void;
}) {
  const { ref } = useSlidePresence<HTMLElement>('x');
  const photos = media.filter((m) => m.kind === 'image' || m.kind === 'video').reverse();
  const rest = media.filter((m) => m.kind !== 'image' && m.kind !== 'video').reverse();
  return (
    <section ref={ref} aria-label="Photos, files and links" className="absolute inset-0 z-10 flex flex-col bg-panel">
      <header className="flex h-[60px] shrink-0 items-center gap-1 px-2.5">
        <IconButton label="Back to the details" onClick={onBack}>
          <ArrowLeft size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <h2 className="text-[15px] font-semibold">Photos, files and links</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
        {media.length === 0 && (
          <p className="pt-12 text-center text-[14px] text-ink2">Nothing was shared here yet</p>
        )}
        <div className="grid grid-cols-3 gap-1.5">
          {photos.map((item) => (
            <Photo key={item.mediaId} item={item} onOpen={onOpenPhoto} />
          ))}
        </div>
        <ul className="pt-3">
          {rest.map((item) => {
            const Icon = item.kind === 'link' ? Link2 : item.kind === 'audio' ? Mic : FileText;
            const name =
              item.kind === 'audio' ? 'Voice message' : item.kind === 'link' ? item.url : item.fileName;
            const size = item.durationMs
              ? formatDuration(item.durationMs)
              : item.sizeBytes
                ? formatBytes(item.sizeBytes)
                : '';
            return (
              <li key={item.mediaId}>
                <button
                  type="button"
                  onClick={() => onJumpToMessage(item.messageId)}
                  className="focus-ring-in flex w-full items-center gap-3 rounded-xl px-1.5 py-2 text-start hover:bg-hover"
                >
                  <Icon size={19} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-ink2" />
                  <span className="min-w-0 flex-1">
                    <bdi className="block truncate text-[14px]">{name}</bdi>
                    <span className="block truncate text-[12px] text-ink2 tabular-nums">
                      {[item.senderName, size, formatSidebarTime(item.createdAt)].filter(Boolean).join(', ')}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
