import { Copy, MessageCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { isNumber } from '@/lib/format';
import { useLannerStore } from '@/store/useLannerStore';
import type { Person } from '@/transport';

/** Who somebody is: from a mention, or from a name in a group. */
export function PersonCard({ onOpenChat }: { onOpenChat: (chatId: string) => void }) {
  const person = useLannerStore((s) => s.personCard);
  const close = useLannerStore((s) => s.setPersonCard);
  return createPortal(
    <Dialog open={person !== null} title="Profile" width={340} onClose={() => close(null)}>
      {person && <Body key={person.id} id={person.id} name={person.name} onOpenChat={onOpenChat} />}
    </Dialog>,
    document.body,
  );
}

function Body({ id, name, onOpenChat }: { id: string; name: string; onOpenChat: (chatId: string) => void }) {
  const { getPerson, startChat, setPersonCard, showNotice } = useLannerStore.getState();
  const [person, setPerson] = useState<Person | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    getPerson(id).then(
      (got) => !gone && setPerson(got),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [getPerson, id]);

  const open = (chatId: string) => {
    setPersonCard(null);
    onOpenChat(chatId);
  };
  const write = async () => {
    setBusy(true);
    try {
      const chatId = await startChat({ contactId: id });
      if (chatId) open(chatId);
    } catch {
      showNotice('Couldn’t open this chat. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const title = person?.displayName || name;
  const number = person?.phoneNumber;
  const me = id === 'me';

  return (
    <div className="px-6 pt-1 pb-6">
      <div className="flex flex-col items-center text-center">
        <Avatar name={title} seed={id} url={person?.avatarUrl} size={112} />
        <h3 className="mt-3 max-w-full truncate text-[20px] leading-7 font-semibold text-ink">
          <bdi>{title}</bdi>
        </h3>
        {/* Its height is there from the start, so nothing moves when the rest comes */}
        <div className="min-h-[60px] w-full">
          {(person || failed) && (
            <div className="content-in">
              {number ? (
                <button
                  type="button"
                  aria-label={`Copy the number ${number}`}
                  onClick={() => {
                    navigator.clipboard.writeText(number).then(
                      () => showNotice('Number copied'),
                      () => showNotice('Couldn’t copy the number'),
                    );
                  }}
                  className="press focus-ring-in mx-auto mt-0.5 flex h-8 items-center gap-2 rounded-lg px-2.5 text-[14px] text-ink2 tabular-nums hover:bg-hover hover:text-ink"
                >
                  {isNumber(title) ? 'Copy the number' : <span dir="ltr">{number}</span>}
                  <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : (
                <p className="mt-1 text-[14px] leading-6 text-ink2">
                  {person?.username ? <bdi>@{person.username.replace(/^@/, '')}</bdi> : failed ? 'Couldn’t load the rest of this profile' : 'Their number is hidden'}
                </p>
              )}
              {person?.about && (
                <p dir="auto" className="mt-1 text-[14px] leading-5 break-words text-ink2">
                  {person.about}
                </p>
              )}
              {me && <p className="mt-1 text-[14px] leading-5 text-ink2">This is you</p>}
            </div>
          )}
        </div>
      </div>
      {!me && (
        <Button main data-first disabled={busy} onClick={() => void write()} className="mt-4 w-full">
          <span className="flex items-center gap-2">
            <MessageCircle size={18} strokeWidth={1.75} aria-hidden="true" />
            Message
          </span>
        </Button>
      )}
      {person && person.groups.length > 0 && (
        <section className="content-in -mx-3 pt-4">
          <h4 className="px-3 pb-1 text-[12px] font-semibold text-green-text">
            {person.groups.length === 1 ? '1 group in common' : `${person.groups.length} groups in common`}
          </h4>
          <ul className="max-h-[156px] overflow-y-auto overscroll-contain">
            {person.groups.map((group) => (
              <li key={group.id}>
                <button
                  type="button"
                  onClick={() => open(group.id)}
                  className="focus-ring-in flex h-13 w-full items-center gap-3 rounded-xl px-3 hover:bg-hover"
                >
                  <Avatar name={group.title} seed={group.id} url={group.avatarUrl} isGroup size={36} />
                  <bdi className="min-w-0 flex-1 truncate text-start text-[14px] text-ink">{group.title}</bdi>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
