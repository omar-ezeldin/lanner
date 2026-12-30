import { useState } from 'react';
import { createPortal } from 'react-dom';
import { PeoplePick } from '@/components/groups/PeoplePick';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { PicturePick } from '@/components/ui/PicturePick';
import { Switch } from '@/components/ui/Switch';
import { notAddedText, rightsIn } from '@/lib/groups';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatDetails, Contact, GroupChange } from '@/transport';

const said = (error: unknown) => (error instanceof Error && error.message ? error.message : 'That didn’t work. Try again.');

/** Its name, words and picture; for admins also who may do what. */
export function EditGroup({ chat, open, onClose }: { chat: ChatDetails; open: boolean; onClose: () => void }) {
  return createPortal(
    <Dialog open={open} title="Edit group" width={420} onClose={onClose}>
      <EditBody key={chat.id} chat={chat} onDone={onClose} />
    </Dialog>,
    document.body,
  );
}

const RULES = [
  ['adminsWrite', 'Only admins can write'],
  ['adminsEdit', 'Only admins can change name and picture'],
  ['adminsAdd', 'Only admins can add people'],
] as const;

function EditBody({ chat, onDone }: { chat: ChatDetails; onDone: () => void }) {
  // As it was when this opened: what somebody else changes meanwhile isn't changed back
  const [was] = useState(chat);
  const [title, setTitle] = useState(chat.title);
  const [words, setWords] = useState(chat.description ?? '');
  const [picture, setPicture] = useState<string | null>(null);
  const [rules, setRules] = useState(chat.rules ?? {});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const { admin } = rightsIn(chat);

  const change: GroupChange = {
    ...(title.trim() !== was.title && { title: title.trim() }),
    ...(words.trim() !== (was.description ?? '') && { description: words.trim() }),
    ...(picture !== null && { picture }),
    ...Object.fromEntries(RULES.flatMap(([id]) => (Boolean(rules[id]) !== Boolean(was.rules?.[id]) ? [[id, Boolean(rules[id])]] : []))),
  };
  const same = Object.keys(change).length === 0;
  const save = async () => {
    if (busy || !title.trim()) return;
    if (same) return onDone();
    setBusy(true);
    setFailed('');
    try {
      await useLannerStore.getState().changeGroup(chat.id, change);
      onDone();
    } catch (error) {
      setFailed(said(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-col gap-4 overflow-y-auto px-6 pt-2 pb-6"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex justify-center">
        <PicturePick name={chat.title} seed={chat.id} url={picture ?? chat.avatarUrl} isGroup size={96} label="Picture of the group" onPick={setPicture} onFail={setFailed} />
      </div>
      <Field label="Name" value={title} onChange={setTitle} max={100} first />
      <Field label="Description" value={words} onChange={setWords} max={2048} lines={3} placeholder="What it is about" />
      {admin && (
        <div className="-mx-3">
          {RULES.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="switch"
              aria-checked={Boolean(rules[id])}
              onClick={() => setRules({ ...rules, [id]: !rules[id] })}
              className="focus-ring-in flex min-h-11 w-full items-center gap-4 rounded-xl px-3 py-2 text-start text-[14px] text-ink hover:bg-hover"
            >
              <span className="flex-1">{label}</span>
              <Switch on={Boolean(rules[id])} />
            </button>
          ))}
        </div>
      )}
      {failed && (
        <p role="alert" className="content-in text-[14px] leading-5 text-danger">
          {failed}
        </p>
      )}
      <Button main type="submit" disabled={busy || same || !title.trim()} className="w-full">
        {busy ? 'Saving' : 'Save'}
      </Button>
    </form>
  );
}

export function AddMembers({ chat, open, onClose }: { chat: ChatDetails; open: boolean; onClose: () => void }) {
  return createPortal(
    <Dialog open={open} title="Add people" width={420} onClose={onClose}>
      <AddBody key={chat.id} chat={chat} onDone={onClose} />
    </Dialog>,
    document.body,
  );
}

function AddBody({ chat, onDone }: { chat: ChatDetails; onDone: () => void }) {
  const [people, setPeople] = useState<Contact[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const add = async () => {
    if (busy || people.length === 0) return;
    setBusy(true);
    setFailed('');
    const { changeGroup, showNotice } = useLannerStore.getState();
    try {
      const { notAdded = [] } = (await changeGroup(chat.id, { addMembers: people.map((p) => p.id) })) ?? {};
      onDone();
      showNotice(notAdded.length ? notAddedText(notAdded) : people.length === 1 ? `${people[0]!.displayName} is in the group` : `${people.length} people are in the group`);
    } catch (error) {
      setFailed(said(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-0 flex-col px-5 pt-2 pb-5">
      <PeoplePick first chosen={people} onChange={setPeople} without={chat.participants.map((p) => p.id)} className="h-[420px] shrink" />
      {failed && (
        <p role="alert" className="content-in pt-2 text-[14px] leading-5 text-danger">
          {failed}
        </p>
      )}
      <Button main disabled={busy || people.length === 0} onClick={() => void add()} className="mt-3 w-full tabular-nums">
        {busy ? 'Adding' : people.length > 1 ? `Add ${people.length} people` : 'Add'}
      </Button>
    </div>
  );
}
