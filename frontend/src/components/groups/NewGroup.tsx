import { useState } from 'react';
import { PeoplePick } from '@/components/groups/PeoplePick';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { PicturePick } from '@/components/ui/PicturePick';
import { notAddedText } from '@/lib/groups';
import { useLannerStore } from '@/store/useLannerStore';
import type { Contact } from '@/transport';

/** A name, maybe a picture, and who is in it: all on one page. */
export function NewGroup({ onOpenChat }: { onOpenChat: (chatId: string) => void }) {
  const [title, setTitle] = useState('');
  const [picture, setPicture] = useState('');
  const [people, setPeople] = useState<Contact[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const ready = title.trim() !== '' && people.length > 0;

  const make = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setFailed('');
    const { createGroup, showNotice } = useLannerStore.getState();
    try {
      const made = await createGroup({ title: title.trim(), picture: picture || undefined, addMembers: people.map((p) => p.id) });
      if (!made?.chat) return;
      onOpenChat(made.chat.id);
      if (made.notAdded?.length) showNotice(notAddedText(made.notAdded));
      else if (made.unfinished) showNotice('The group is there. Its picture wasn’t taken, add it in the details.');
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'The group wasn’t made. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
      <div className="flex shrink-0 items-center gap-3 px-1 pb-4">
        <PicturePick name={title} seed="new" url={picture} isGroup size={60} label="Picture of the group" onPick={setPicture} onFail={setFailed} />
        <div className="flex-1">
          <Field label="Name of the group" hidden placeholder="Name of the group" value={title} onChange={setTitle} max={100} first />
        </div>
      </div>
      <PeoplePick chosen={people} onChange={setPeople} className="flex-1" />
      {failed && (
        <p role="alert" className="content-in px-2 pt-2 text-[14px] leading-5 text-danger">
          {failed}
        </p>
      )}
      <Button main disabled={!ready || busy} onClick={() => void make()} className="mt-3 w-full tabular-nums">
        {busy ? 'Making it' : !people.length ? 'Choose who is in it' : !title.trim() ? 'Give it a name' : `Make the group, ${people.length + 1} people`}
      </Button>
    </div>
  );
}
