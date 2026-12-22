import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar } from '@/components/ui/Avatar';
import { Dialog } from '@/components/ui/Dialog';
import { Ticks } from '@/components/ui/Ticks';
import { getBidiProps } from '@/lib/bidi';
import { formatMessageTime, formatDateSeparator } from '@/lib/format';
import { messagePreview } from '@/lib/preview';
import { useLannerStore } from '@/store/useLannerStore';
import type { MessageInfo as Info, MessageRecord } from '@/transport';

const when = (iso?: string) => (iso ? `${formatDateSeparator(iso)}, ${formatMessageTime(iso)}` : 'Not yet');

/** Who has got it, and who has read it. */
export function MessageInfo() {
  const message = useLannerStore((s) => s.infoFor);
  const setInfoFor = useLannerStore((s) => s.setInfoFor);
  return createPortal(
    <Dialog open={message !== null} title="Message info" width={400} onClose={() => setInfoFor(null)}>
      {message && <Body message={message} />}
    </Dialog>,
    document.body,
  );
}

function Body({ message }: { message: MessageRecord }) {
  const getMessageInfo = useLannerStore((s) => s.getMessageInfo);
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    getMessageInfo(message.chatId, message.id).then(
      (got) => !gone && setInfo(got),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [getMessageInfo, message]);
  const text = messagePreview(message);
  const read = info?.people?.filter((p) => p.readAt) ?? [];
  const got = info?.people?.filter((p) => !p.readAt && p.deliveredAt) ?? [];
  const waiting = info?.people?.filter((p) => !p.deliveredAt) ?? [];
  return (
    <div className="min-h-40 overflow-y-auto px-6 pt-2 pb-6 text-[14px]">
      <p {...getBidiProps(text)} className="line-clamp-3 rounded-[10px] bg-out px-3 py-2 text-[15px] text-ink">
        {text}
      </p>
      {failed && (
        <p role="alert" className="mt-4 text-danger">
          Couldn’t load this. Close it and try again.
        </p>
      )}
      {info && (
        <div className="content-in">
          <dl className="mt-3">
            <Line name="Sent" value={when(info.sentAt)} status="sent" />
            {!info.people && <Line name="Delivered" value={when(info.deliveredAt)} status="delivered" />}
            {!info.people && <Line name="Read" value={when(info.readAt)} status="read" />}
          </dl>
          <People name="Read by" list={read.map((p) => ({ ...p, at: p.readAt }))} />
          <People name="Delivered to" list={got.map((p) => ({ ...p, at: p.deliveredAt }))} />
          <People name="Not delivered yet" list={waiting} />
        </div>
      )}
    </div>
  );
}

function Line({ name, value, status }: { name: string; value: string; status: MessageRecord['status'] }) {
  return (
    <div className="flex h-10 items-center gap-3">
      <span className="flex w-5 justify-center text-ink3">
        <Ticks status={status} />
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
      <h3 className="pt-3 pb-1 text-[12px] font-semibold text-green-text">{name}</h3>
      <ul>
        {list.map((p) => (
          <li key={p.id} className="flex h-12 items-center gap-3">
            <Avatar name={p.name} seed={p.id} size={32} />
            <bdi className="min-w-0 flex-1 truncate">{p.name}</bdi>
            {p.at && <span className="text-ink2 tabular-nums">{when(p.at)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
