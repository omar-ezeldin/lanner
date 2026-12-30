import { Copy, Download, Forward, Info, Pin, PinOff, Star, StarOff, Trash2, X } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuItem, MenuItemTwice, type MenuPoint } from '@/components/ui/Menu';
import { copyText } from '@/lib/copy';
import { messagePreview } from '@/lib/preview';
import { Pop } from '@/motion/Pop';
import { useSlidePresence } from '@/motion/useSlidePresence';
import { canDeleteForEveryone, NOT_DONE, useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary, MessageRecord } from '@/transport';

export const PINNED_HEIGHT = 48;

/** Comes out from behind the header while a message is pinned. */
export function PinnedBar({
  message,
  onJump,
  onUnpin,
}: {
  message: MessageRecord;
  onJump: () => void;
  onUnpin: () => void;
}) {
  const { ref } = useSlidePresence<HTMLDivElement>('y', -1);
  const text = messagePreview(message);
  return (
    <div className="absolute inset-x-0 top-full overflow-hidden">
      <div
        ref={ref}
        className="flex items-center gap-1 border-b border-line bg-panel ps-2 pe-3"
        style={{ height: PINNED_HEIGHT }}
      >
        <button
          type="button"
          onClick={onJump}
          aria-label={`Go to the pinned message: ${text}`}
          className="focus-ring-in flex h-10 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 text-start hover:bg-hover"
        >
          <Pin size={17} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-green-text" />
          <bdi className="min-w-0 truncate text-[14px]">{text}</bdi>
        </button>
        <IconButton label="Unpin this message" size={32} onClick={onUnpin}>
          <X size={18} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );
}

/** What can take the place of the message box. */
export function BottomBar({ chat, messages }: { chat: ChatSummary; messages: MessageRecord[] }) {
  const selected = useLannerStore((s) => s.selected);
  const updateChat = useLannerStore((s) => s.updateChat);
  return (
    <AnimatePresence>
      {selected ? (
        <Bar key="select">
          <Selected chat={chat} messages={messages.filter((m) => selected.includes(m.id) && !m.deleted)} />
        </Bar>
      ) : chat.isBlocked ? (
        <Bar key="blocked">
          <p className="min-w-0 flex-1 truncate ps-3 text-[14px] text-ink2">
            You blocked <bdi>{chat.title}</bdi>
          </p>
          <button
            type="button"
            onClick={() => void updateChat(chat.id, { isBlocked: false }).catch(() => useLannerStore.getState().showNotice(NOT_DONE))}
            className="press focus-ring-in h-10 rounded-full px-4 text-[14px] font-semibold text-green-text hover:bg-hover"
          >
            Unblock
          </button>
        </Bar>
      ) : chat.hasLeft ? (
        <Bar key="left">
          <p className="flex-1 text-center text-[14px] text-ink2">You left this group</p>
        </Bar>
      ) : chat.isOfficial ? (
        <Bar key="official">
          <p className="flex-1 text-center text-[14px] text-ink2">News from WhatsApp. You can’t answer here</p>
        </Bar>
      ) : chat.adminsOnly ? (
        <Bar key="admins">
          <p className="flex-1 text-center text-[14px] text-ink2">Only admins can write here</p>
        </Bar>
      ) : null}
    </AnimatePresence>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[31] flex justify-center px-3 pb-3">
      <Pop
        away="translateY(40px)"
        className="pointer-events-auto flex h-12 w-full max-w-[1000px] items-center gap-1 rounded-[24px] bg-panel px-1"
      >
        {children}
      </Pop>
    </div>
  );
}

function Selected({ chat, messages }: { chat: ChatSummary; messages: MessageRecord[] }) {
  const { setSelected, starMessage, pinMessage, setInfoFor, setForwarding, deleteMessages, saveFile } = useLannerStore.getState();
  const [deleteAt, setDeleteAt] = useState<MenuPoint | null>(null);
  const none = messages.length === 0;
  const only = messages.length === 1 ? messages[0] : undefined;
  const starred = !none && messages.every((m) => m.isStarred);
  const texts = messages.map((m) => (m.viewOnce ? '' : m.body || m.media?.caption)).filter(Boolean);
  const files = messages.filter((m) => m.media?.fullUrl && !m.viewOnce && m.kind !== 'sticker');
  const forEveryone = !none && !chat.isSelfChat && messages.every(canDeleteForEveryone);
  const remove = (scope: 'me' | 'everyone') => {
    setDeleteAt(null);
    setSelected(null);
    void deleteMessages(chat.id, messages.map((m) => m.id), scope);
  };
  return (
    <>
      <IconButton label="Stop selecting (Esc)" onClick={() => setSelected(null)}>
        <X size={20} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
      <p role="status" className="min-w-0 flex-1 truncate px-1 text-[14px] tabular-nums">
        {none ? 'Click the messages you want' : messages.length}
        {!none && <span className="max-[560px]:sr-only"> selected</span>}
      </p>
      {only && (
        <IconButton
          label="Message info"
          className="content-in"
          onClick={() => {
            setSelected(null);
            setInfoFor(only);
          }}
        >
          <Info size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
      )}
      {only && (
        <IconButton
          label={only.isPinned ? 'Unpin' : 'Pin'}
          className="content-in"
          onClick={() => {
            setSelected(null);
            void pinMessage(chat.id, only.id, !only.isPinned);
          }}
        >
          {only.isPinned ? (
            <PinOff size={20} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Pin size={20} strokeWidth={1.75} aria-hidden="true" />
          )}
        </IconButton>
      )}
      <IconButton
        label={starred ? 'Remove the stars' : 'Star'}
        disabled={none}
        onClick={() => {
          for (const m of messages) void starMessage(chat.id, m.id, !starred);
          setSelected(null);
        }}
      >
        {starred ? (
          <StarOff size={20} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Star size={20} strokeWidth={1.75} aria-hidden="true" />
        )}
      </IconButton>
      <IconButton
        label="Copy the text"
        disabled={texts.length === 0}
        onClick={() => {
          setSelected(null);
          copyText(texts.join('\n'));
        }}
      >
        <Copy size={19} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
      {files.length > 0 && (
        <IconButton
          label={files.length === 1 ? 'Save the file' : `Save ${files.length} files`}
          className="content-in"
          onClick={async () => {
            setSelected(null);
            // One after the other: each may ask where it should go
            for (const m of files) await saveFile(m.media!.fullUrl!, m.media!.fileName ?? 'photo');
          }}
        >
          <Download size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
      )}
      <IconButton label="Forward" disabled={messages.every((m) => m.viewOnce)} onClick={() => setForwarding(messages)}>
        <Forward size={21} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
      <IconButton
        label={forEveryone || none || chat.isSelfChat ? 'Delete' : 'Delete for me'}
        disabled={none}
        aria-haspopup={forEveryone ? 'menu' : undefined}
        aria-expanded={forEveryone ? deleteAt !== null : undefined}
        className="hover:text-danger"
        onClick={(e) => {
          // Nothing to choose, nothing to ask
          if (!forEveryone) return remove('me');
          const box = e.currentTarget.getBoundingClientRect();
          setDeleteAt({ x: box.right, y: box.top - 8, byKey: e.detail === 0, up: true });
        }}
      >
        <Trash2 size={20} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
      <Menu at={deleteAt} label="Delete" onClose={() => setDeleteAt(null)}>
        <MenuItemTwice icon={Trash2} ask="Sure? Click again" onSelect={() => remove('everyone')}>
          Delete for everyone
        </MenuItemTwice>
        <MenuItem icon={Trash2} danger onSelect={() => remove('me')}>
          Delete for me
        </MenuItem>
      </Menu>
    </>
  );
}
