import {
  Archive,
  ArchiveRestore,
  Ban,
  Bell,
  BellOff,
  ChevronRight,
  Copy,
  Eraser,
  FileText,
  FolderDown,
  Gauge,
  Link2,
  LogOut,
  Pencil,
  RotateCcw,
  UserPlus,
  Mic,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { Official } from '@/components/ui/Official';
import { memo, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { ArrowLeft } from 'lucide-react';
import { LabelChoices } from '@/components/chat/ChatMenu';
import { MenuChoice } from '@/components/ui/SubMenu';
import { Still } from '@/components/ui/Still';
import { askClear, askLeaveOrDelete, canLeave, copyNumber, toggleBlock } from '@/lib/chatActions';
import { Avatar, BigAvatar } from '@/components/ui/Avatar';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuItem, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { cn } from '@/lib/cn';
import { focusMessageBox } from '@/lib/focus';
import { formatBytes, formatCount, formatDuration, formatSidebarTime, isNumber } from '@/lib/format';
import { copyText } from '@/lib/copy';
import { rightsIn } from '@/lib/groups';
import { AddMembers, EditGroup } from '@/components/groups/EditGroup';
import { saveChat } from '@/lib/saveChat';
import { ChatSearch } from '@/components/drawer/ChatSearch';
import { Member } from '@/components/drawer/Member';
import { PersonPage } from '@/components/drawer/PersonPage';
import { useSlidePresence } from '@/motion/useSlidePresence';
import { useLannerStore, VOICE_SPEEDS } from '@/store/useLannerStore';
import type { ChatCommunity, ChatDetails, ChatSummary, MediaItem } from '@/transport';

const NOTHING: MediaItem[] = [];

/** About the open chat. Slides in from the right, the conversation makes room. */
export function Details({
  chat,
  details,
  onJumpToMessage,
  onOpenChat,
}: {
  chat: ChatSummary;
  details?: ChatDetails;
  onOpenChat: (chatId: string) => void;
  onJumpToMessage: (messageId: string) => void;
}) {
  const { ref, isPresent } = useSlidePresence<HTMLElement>('x');
  const open = useLannerStore((s) => s.rightDrawer);
  // Going away it still shows what it showed
  const shown = useRef(open);
  if (open) shown.current = open;
  const page = shown.current;
  const opened = useRef(open);
  if (open && open !== opened.current) opened.current = null;
  const person = useLannerStore((s) => s.personCard !== null);
  const covered = person || page === 'media' || page === 'search';
  const setRightDrawer = useLannerStore((s) => s.setRightDrawer);
  const media = useLannerStore((s) => s.mediaByChat[chat.id] ?? NOTHING);
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);
  const toggleMute = useLannerStore((s) => s.toggleMute);
  const toggleArchive = useLannerStore((s) => s.toggleArchive);
  const updateChat = useLannerStore((s) => s.updateChat);
  const [exportAt, setExportAt] = useState<MenuPoint | null>(null);
  const [labelsAt, setLabelsAt] = useState<MenuPoint | null>(null);
  const [speedAt, setSpeedAt] = useState<MenuPoint | null>(null);
  const rights = rightsIn(details);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  // They belong to the group they were opened for
  useEffect(() => {
    setEditing(false);
    setAdding(false);
  }, [chat.id]);
  const [linkAt, setLinkAt] = useState<MenuPoint | null>(null);
  const copyLink = async (reset: boolean) => {
    const { groupLink, showNotice } = useLannerStore.getState();
    try {
      copyText(await groupLink(chat.id, reset), reset ? 'The old link is off. The new one is copied' : 'Invite link copied');
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Couldn’t get the link. Try again.');
    }
  };
  const setSpeed = (voiceSpeed: number | null) => {
    setSpeedAt(null);
    void updateChat(chat.id, { voiceSpeed }).then(() => useLannerStore.getState().refreshVoiceSpeed());
  };

  const photos = media.filter((m) => m.kind === 'image' || m.kind === 'video');
  const close = () => {
    setRightDrawer(null);
    focusMessageBox();
  };
  const save = (format: 'json' | 'html') => {
    setExportAt(null);
    void saveChat(chat.id, format);
  };

  return (
    <aside
      ref={ref}
      aria-label={page === 'person' ? 'Profile' : page === 'search' ? 'Search' : 'Chat details'}
      className={cn(
        'z-40 flex h-full w-[320px] shrink-0 flex-col border-s border-line bg-panel max-[1100px]:absolute max-[1100px]:inset-y-0 max-[1100px]:right-0 max-[1100px]:shadow-(--c-shadow) max-[760px]:w-full',
        isPresent ? 'relative overflow-hidden' : 'pointer-events-none absolute inset-y-0 right-0',
      )}
    >
      <header inert={covered} className="flex h-[60px] shrink-0 items-center gap-1 px-2.5">
        <IconButton label="Close the details (Esc)" onClick={close}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <h2 className="flex-1 text-[15px] font-semibold">Details</h2>
        {rights.edit && (
          <IconButton label="Edit the group" onClick={() => setEditing(true)}>
            <Pencil size={18} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
        )}
      </header>
      {chat.isGroup && details && (
        <>
          <EditGroup chat={details} open={editing} onClose={() => setEditing(false)} />
          <AddMembers chat={details} open={adding} onClose={() => setAdding(false)} />
        </>
      )}

      <div inert={covered} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">
        <div className="flex flex-col items-center px-4 pt-2 pb-5 text-center">
          <BigAvatar
            name={chat.title}
            seed={chat.id}
            url={chat.avatarUrl}
            isGroup={chat.isGroup}
            size={112}
          />
          <h3 className="own-ink mt-3 flex items-center gap-1.5 text-[20px] leading-7 font-semibold">
            <bdi>{chat.title}</bdi>
            {chat.isOfficial && <Official size={20} />}
          </h3>
          {details?.phoneNumber && (
            <button
              type="button"
              onClick={() => void copyNumber(chat)}
              aria-label={`Copy the number ${details.phoneNumber}`}
              title="Copy the number"
              className="press focus-ring-in mt-0.5 flex h-8 items-center gap-2 rounded-lg px-2.5 text-[14px] text-ink2 tabular-nums hover:bg-hover hover:text-ink"
            >
              {isNumber(chat.title) ? 'Copy the number' : <span dir="ltr">{details.phoneNumber}</span>}
              <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          {details?.description && (
            <p dir="auto" className="own-ink mt-2 max-w-full text-[14px] break-words whitespace-pre-wrap text-ink2">
              {details.description}
            </p>
          )}
          {chat.labels && chat.labels.length > 0 && (
            <ul aria-label="Labels" className="mt-3 flex flex-wrap justify-center gap-1.5">
              {chat.labels.map((label) => (
                <li key={label} dir="auto" className="content-in rounded-full bg-raised px-3 py-1 text-[12px] text-ink2">
                  {label}
                </li>
              ))}
            </ul>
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
        <Action icon={Tag} menu onClick={(e) => setLabelsAt(pointBelow(e.currentTarget, e.detail === 0))}>
          Labels
        </Action>
        <Menu at={labelsAt} label="Labels" onClose={() => setLabelsAt(null)}>
          <LabelChoices
            chat={chat}
            act={(action) => () => {
              setLabelsAt(null);
              void action();
            }}
          />
        </Menu>
        <Action
          icon={Gauge}
          menu
          value={chat.voiceSpeed ? `${chat.voiceSpeed}×` : undefined}
          onClick={(e) => setSpeedAt(pointBelow(e.currentTarget, e.detail === 0))}
        >
          Voice message speed
        </Action>
        <Menu at={speedAt} label="Voice message speed" onClose={() => setSpeedAt(null)}>
          <MenuChoice one on={!chat.voiceSpeed} onSelect={() => setSpeed(null)}>
            Same as in Settings
          </MenuChoice>
          {VOICE_SPEEDS.map((speed) => (
            <MenuChoice key={speed} one on={chat.voiceSpeed === speed} onSelect={() => setSpeed(speed)}>
              {speed}×
            </MenuChoice>
          ))}
        </Menu>
        <Action icon={FolderDown} menu onClick={(e) => setExportAt(pointBelow(e.currentTarget, e.detail === 0))}>
          Save a copy of this chat
        </Action>
        <Action icon={chat.isArchived ? ArchiveRestore : Archive} onClick={() => void toggleArchive(chat.id)}>
          {chat.isArchived ? 'Move back to chats' : 'Archive'}
        </Action>
        <Menu at={exportAt} label="Save a copy of this chat" onClose={() => setExportAt(null)}>
          <MenuItem icon={FileText} onSelect={() => save('html')}>
            To read (HTML)
          </MenuItem>
          <MenuItem icon={FileText} onSelect={() => save('json')}>
            As data (JSON)
          </MenuItem>
        </Menu>

        {chat.community && <CommunityGroups community={chat.community} chatId={chat.id} onOpenChat={onOpenChat} />}

        {chat.isGroup && details && (
          <>
            <h3 className="px-3 pt-5 pb-1 text-[12px] font-semibold text-green-text">
              {formatCount(details.participants.length)} members
            </h3>
            {rights.add && (
              <Action icon={UserPlus} onClick={() => setAdding(true)}>
                Add people
              </Action>
            )}
            {rights.admin && (
              <Action icon={Link2} menu onClick={(e) => setLinkAt(pointBelow(e.currentTarget, e.detail === 0))}>
                Invite link
              </Action>
            )}
            <Menu at={linkAt} label="Invite link" onClose={() => setLinkAt(null)}>
              <MenuItem
                icon={Copy}
                onSelect={() => {
                  setLinkAt(null);
                  void copyLink(false);
                }}
              >
                Copy the link
              </MenuItem>
              <MenuItem
                icon={RotateCcw}
                danger
                onSelect={() => {
                  setLinkAt(null);
                  useLannerStore.getState().ask({
                    title: 'Make a new link?',
                    text: 'The old one stops working for everybody who has it. Whoever joined stays in the group.',
                    action: 'Make a new link',
                    danger: true,
                    run: () => copyLink(true),
                  });
                }}
              >
                Make a new link…
              </MenuItem>
            </Menu>
            <ul>
              {details.participants.map((person) => (
                <Member key={person.id} person={person} chat={details} onOpenChat={onOpenChat} />
              ))}
            </ul>
          </>
        )}

        <div className="mt-3 border-t border-line pt-3">
          {!chat.isGroup && !chat.isSelfChat && (
            <Action icon={Ban} danger={!chat.isBlocked} onClick={() => void toggleBlock(chat)}>
              {chat.isBlocked ? 'Unblock' : 'Block'}
            </Action>
          )}
          <Action icon={Eraser} danger onClick={() => askClear(chat)}>
            Clear chat…
          </Action>
          <Action icon={canLeave(chat) ? LogOut : Trash2} danger onClick={() => askLeaveOrDelete(chat)}>
            {canLeave(chat) ? 'Leave group…' : 'Delete chat…'}
          </Action>
        </div>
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
        {page === 'search' && (
          <ChatSearch key="search" chatId={chat.id} title={chat.title} inPlace={opened.current === 'search'} onJump={onJumpToMessage} />
        )}
        {person && <PersonPage key="person" onOpenChat={onOpenChat} />}
      </AnimatePresence>
    </aside>
  );
}

/** The other groups of its community, one click away. */
function CommunityGroups({
  community,
  chatId,
  onOpenChat,
}: {
  community: ChatCommunity;
  chatId: string;
  onOpenChat: (chatId: string) => void;
}) {
  const listCommunityChats = useLannerStore((s) => s.listCommunityChats);
  const [groups, setGroups] = useState<ChatSummary[]>([]);
  useEffect(() => {
    let gone = false;
    listCommunityChats(community.id).then(
      (list) => !gone && setGroups(list),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [community.id, listCommunityChats]);
  const others = groups.filter((g) => g.id !== chatId);
  if (others.length === 0) return null;
  return (
    <section className="content-in">
      <h3 className="truncate px-3 pt-5 pb-1 text-[12px] font-semibold text-green-text">
        Also in <bdi>{community.title}</bdi>
      </h3>
      <ul>
        {others.map((g) => (
          <li key={g.id}>
            <button
              type="button"
              onClick={() => onOpenChat(g.id)}
              className="focus-ring-in flex h-12 w-full items-center gap-3 rounded-xl px-3 text-start text-[14px] hover:bg-hover"
            >
              <Avatar name={g.title} seed={g.id} url={g.avatarUrl} isGroup size={32} />
              <bdi className="min-w-0 flex-1 truncate text-left">{g.title}</bdi>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Action({
  icon: Icon,
  onClick,
  danger,
  menu,
  value,
  children,
}: {
  icon: typeof Bell;
  danger?: boolean;
  /** It opens a menu. */
  menu?: boolean;
  /** What it is set to. */
  value?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup={menu ? 'menu' : undefined}
      className={cn(
        'focus-ring-in flex h-11 w-full items-center gap-3.5 rounded-xl px-3 text-start text-[14px] hover:bg-hover',
        danger && 'text-danger',
      )}
    >
      <Icon size={19} strokeWidth={1.75} aria-hidden="true" className={danger ? '' : 'text-ink2'} />
      <span className="flex-1">{children}</span>
      {value && <span className="content-in text-ink2 tabular-nums">{value}</span>}
    </button>
  );
}

const Photo = memo(function Photo({ item, onOpen }: { item: MediaItem; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      data-photo-id={item.mediaId}
      onClick={() => onOpen(item.mediaId)}
      aria-label={`${item.kind === 'video' ? 'Open video' : 'Open photo'}${item.caption ? `: ${item.caption}` : ''}`}
      className="focus-ring press relative block aspect-square overflow-hidden rounded-lg bg-raised [content-visibility:auto]"
    >
      <Still kind={item.kind} thumbUrl={item.thumbUrl} url={item.url} sizeBytes={item.sizeBytes} />
      {item.kind === 'video' && (
        <span className="absolute bottom-1 left-1 rounded-full bg-black/60 px-1.5 py-1 text-[11px] leading-none text-white tabular-nums">
          {item.gif ? 'GIF' : formatDuration(item.durationMs ?? 0)}
        </span>
      )}
    </button>
  );
});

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
              item.kind === 'audio' && !item.fileName ? 'Voice message' : item.kind === 'link' ? item.url : item.fileName;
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
