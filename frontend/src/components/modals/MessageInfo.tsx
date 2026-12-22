import { Clock, Forward, Mic, Pencil } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Avatar } from '@/components/ui/Avatar';
import { Dialog } from '@/components/ui/Dialog';
import { Ticks } from '@/components/ui/Ticks';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { formatMessageTime, formatDateSeparator } from '@/lib/format';
import { messagePreview } from '@/lib/preview';
import { playGlide, prefersReducedMotion } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';
import type { MessageInfo as Info, MessageRecord } from '@/transport';

const when = (iso?: string) => (iso ? `${formatDateSeparator(iso)}, ${formatMessageTime(iso)}` : 'Not yet');

/** Yours: who has got it, and who has read it. Somebody else's: what is known about it. */
export function MessageInfo() {
  // The message as it is now: edited or read while the window is open
  const message = useLannerStore((s) =>
    s.infoFor ? (s.messagesByChat[s.infoFor.chatId]?.find((m) => m.id === s.infoFor!.id) ?? s.infoFor) : null,
  );
  const setInfoFor = useLannerStore((s) => s.setInfoFor);
  return createPortal(
    <Dialog open={message !== null && !message.deleted} title="Message info" width={400} onClose={() => setInfoFor(null)}>
      {message && <Body key={message.id} message={message} />}
    </Dialog>,
    document.body,
  );
}

function Body({ message }: { message: MessageRecord }) {
  const getMessageInfo = useLannerStore((s) => s.getMessageInfo);
  const [asked, setInfo] = useState<Info | null>(null);
  const news = useLannerStore((s) => s.infoNow);
  const info = news ?? asked;
  const [failed, setFailed] = useState(false);
  const { id, chatId, fromMe, status } = message;
  useEffect(() => {
    // Nobody tells you who else has read somebody's message
    if (!fromMe) return;
    let gone = false;
    getMessageInfo(chatId, id).then(
      (got) => !gone && setInfo(got),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [chatId, fromMe, getMessageInfo, id, status]);
  const text = messagePreview(message);
  const extra = (
    <>
      {message.editedAt && <Line name="Edited" value={when(message.editedAt)} icon={<Pencil size={15} strokeWidth={1.75} />} />}
      {message.forwarded && <Line name="Forwarded" icon={<Forward size={16} strokeWidth={1.75} />} />}
    </>
  );
  const read = info?.people?.filter((p) => p.readAt) ?? [];
  const got = info?.people?.filter((p) => !p.readAt && p.deliveredAt) ?? [];
  const waiting = info?.people?.filter((p) => !p.deliveredAt) ?? [];

  // Somebody has read it: the name goes up to the others, and the rest make room
  const listRef = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const now = new Map<string, number>();
    for (const el of listRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? []) {
      const top = el.offsetTop;
      now.set(el.dataset.row!, top);
      const before = places.current.get(el.dataset.row!);
      if (before === undefined || before === top || prefersReducedMotion() || !el.animate) continue;
      playGlide(
        el,
        [{ transform: `translateY(${before - top}px)` }, { transform: 'none' }],
        useLannerStore.getState().slowMo,
      );
    }
    places.current = now;
  }, [info]);
  return (
    <div
      className={cn(
        // The last row has 10 px of its own: together as much as at the sides
        'overflow-y-auto px-6 pt-2 pb-3.5 text-[14px]',
        // Still being asked for: room for what comes
        message.fromMe && !info && !failed && 'min-h-40',
      )}
    >
      <div className={cn('rounded-[10px] px-3 py-2', message.fromMe ? 'bg-out' : 'bg-in')}>
        <p {...getBidiProps(text)} className="line-clamp-3 text-[15px] text-ink">
          {text}
        </p>
      </div>
      {failed && (
        <p role="alert" className="mt-4 mb-2.5 text-danger">
          Couldn’t load this. Close it and try again.
        </p>
      )}
      {!message.fromMe && (
        <dl className="mt-3">
          <Line name="Sent" value={when(message.createdAt)} icon={<Clock size={15} strokeWidth={1.75} />} />
          {extra}
        </dl>
      )}
      {info && (
        <div ref={listRef} className="content-in">
          <dl className="mt-3">
            <Line name="Sent" value={when(info.sentAt)} icon={<Ticks status="sent" />} />
            {!info.people && <Line name="Delivered" value={when(info.deliveredAt)} icon={<Ticks status="delivered" />} />}
            {!info.people && <Line name="Read" value={when(info.readAt)} icon={<Ticks status="read" />} />}
            {!info.people && message.voiceNote && (
              <Line name="Played" value={when(info.playedAt)} icon={<Mic size={16} strokeWidth={1.75} className="text-read" />} />
            )}
            {extra}
          </dl>
          <People name="Read by" list={read.map((p) => ({ ...p, at: p.readAt }))} />
          <People name="Delivered to" list={got.map((p) => ({ ...p, at: p.deliveredAt }))} />
          <People name="Not delivered yet" list={waiting} />
        </div>
      )}
    </div>
  );
}

function Line({ name, value, icon }: { name: string; value?: string; icon: ReactNode }) {
  return (
    <div className="flex h-10 items-center gap-3">
      <span aria-hidden="true" className="flex w-5 justify-center text-ink3">
        {icon}
      </span>
      <dt className="flex-1">{name}</dt>
      <dd className="text-ink2 tabular-nums">{value}</dd>
    </div>
  );
}

function People({ name, list }: { name: string; list: Array<{ id: string; name: string; at?: string }> }) {
  if (list.length === 0) return null;
  return (
    <section>
      <h3 data-row={name} className="pt-3 pb-1 text-[12px] font-semibold text-green-text">{name}</h3>
      <ul>
        {list.map((p) => (
          <li key={p.id} data-row={p.id} className="flex h-12 items-center gap-3">
            <Avatar name={p.name} seed={p.id} size={32} />
            <bdi className="min-w-0 flex-1 truncate">{p.name}</bdi>
            {p.at && <span className="text-ink2 tabular-nums">{when(p.at)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
