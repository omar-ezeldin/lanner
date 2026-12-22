import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Face } from '@/components/ui/Face';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/cn';
import { groupReactions } from '@/lib/reactions';
import { useLannerStore } from '@/store/useLannerStore';
import type { MessageRecord } from '@/transport';

const ROW = 52;

/** Who reacted, and with what. Yours is first and can be taken back here. */
export function Reacted() {
  const asked = useLannerStore((s) => s.reactedTo);
  const setReactedTo = useLannerStore((s) => s.setReactedTo);
  const message = useLannerStore((s) =>
    s.reactedTo ? s.messagesByChat[s.reactedTo.chatId]?.find((m) => m.id === s.reactedTo!.messageId) : undefined,
  );
  const open = Boolean(message && !message.deleted && message.reactions.length > 0);
  const close = () => setReactedTo(null);
  return createPortal(
    <Dialog open={open} title="Reactions" width={400} onClose={close}>
      {message && <Body key={message.id} message={message} first={asked?.emoji} onClose={close} />}
    </Dialog>,
    document.body,
  );
}

function Body({ message, first, onClose }: { message: MessageRecord; first?: string; onClose: () => void }) {
  const toggleReaction = useLannerStore((s) => s.toggleReaction);
  const groups = useMemo(() => groupReactions(message.reactions), [message.reactions]);
  const [picked, setPicked] = useState(first);
  // The last one with that emoji may have been taken back meanwhile
  const emoji = groups.length > 1 && groups.some((g) => g.emoji === picked) ? picked : undefined;
  const list = useMemo(
    () =>
      message.reactions
        .filter((r) => !emoji || r.emoji === emoji)
        .sort((a, b) => Number(b.fromMe) - Number(a.fromMe) || b.updatedAt.localeCompare(a.updatedAt)),
    [emoji, message.reactions],
  );
  const total = message.reactions.length;
  return (
    <>
      {groups.length > 1 && (
        <div role="group" aria-label="Show" className="flex shrink-0 flex-wrap gap-1.5 px-6 pt-2 pb-3">
          <Pick on={!emoji} label={`All ${total}`} onClick={() => setPicked(undefined)}>
            All <span className="tabular-nums">{total}</span>
          </Pick>
          {groups.map((g) => (
            <Pick key={g.emoji} on={g.emoji === emoji} label={`${g.emoji} ${g.count}`} onClick={() => setPicked(g.emoji)}>
              <span className="text-[16px] leading-none">{g.emoji}</span>
              <span className="tabular-nums">{g.count}</span>
            </Pick>
          ))}
        </div>
      )}
      {/* As tall as the whole list would be, so choosing an emoji moves nothing */}
      <ul
        key={emoji ?? 'all'}
        tabIndex={0}
        aria-label={emoji ? `Reacted with ${emoji}` : 'Everyone who reacted'}
        className="content-in focus-ring-in mb-3 overflow-y-auto px-3"
        style={{ height: `min(54vh, ${total * ROW}px)` }}
      >
        {list.map((r) => (
          <li
            key={r.senderId}
            className="flex items-center gap-3 px-3 text-[14px] [content-visibility:auto]"
            style={{ height: ROW }}
          >
            <Face id={r.senderId} name={r.senderName ?? 'Someone'} mine={r.fromMe} size={36} />
            <bdi className="min-w-0 flex-1 truncate text-start">{r.fromMe ? 'You' : (r.senderName ?? 'Someone')}</bdi>
            {r.fromMe && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  void toggleReaction(message.chatId, message.id, r.emoji);
                }}
                className="press focus-ring-in h-8 rounded-lg px-2.5 font-semibold text-green-text hover:bg-hover"
              >
                Remove
              </button>
            )}
            <span className="w-7 text-center text-[20px] leading-none">{r.emoji}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Pick({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'press focus-ring-in flex h-8 items-center gap-1.5 rounded-full px-3 text-[14px]',
        on ? 'bg-green-soft font-semibold text-green-text' : 'bg-inset text-ink2 hover:bg-hover',
      )}
    >
      {children}
    </button>
  );
}
