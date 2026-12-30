import type { Attached } from '@/lib/attached';
import type { Recorder } from '@/lib/recorder';
import { chatOf, useLannerStore } from '@/store/useLannerStore';
import type { MessageRecord } from '@/transport';

/**
 * What didn't go out waits here for the box of its chat, not in the box: that one goes away with every chat that has to
 * be read first, and with another account.
 */
let round = 0;
const listeners = new Set<() => void>();
export const waitingRound = () => round;
export function onWaiting(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const tell = () => {
  round += 1;
  listeners.forEach((l) => l());
};

interface Unsent {
  files: Attached[];
  text: string;
  /** Changes to old messages that weren't made. */
  changes: { message: MessageRecord; text: string }[];
}
const unsent = new Map<string, Unsent>();
const placeOf = (accountId: string, chatId: string) => `${accountId} ${chatId}`;

/** Beside what waits there already. */
export function keepUnsent(accountId: string, chatId: string, more: Partial<Unsent>): void {
  const place = placeOf(accountId, chatId);
  const was = unsent.get(place) ?? { files: [], text: '', changes: [] };
  const again = new Set(more.changes?.map((c) => c.message.id));
  unsent.set(place, {
    files: [...was.files, ...(more.files ?? [])],
    text: [was.text, more.text].filter(Boolean).join('\n'),
    changes: [...was.changes.filter((c) => !again.has(c.message.id)), ...(more.changes ?? [])],
  });
  tell();
}

/** As many files as there is room for, all words, and one change when the box is free for it. */
export function takeUnsent(accountId: string, chatId: string, room: number, freeForChange: boolean) {
  const place = placeOf(accountId, chatId);
  const all = unsent.get(place);
  if (!all) return null;
  const files = all.files.slice(0, Math.max(0, room));
  const left = all.files.slice(files.length);
  const change = freeForChange && all.files.length === 0 ? all.changes[0] : undefined;
  const changes = change ? all.changes.slice(1) : all.changes;
  if (left.length || changes.length) unsent.set(place, { files: left, text: '', changes });
  else unsent.delete(place);
  return { files, text: all.text, change };
}

export interface KeptRecording {
  recorder: Recorder;
  accountId: string;
  chatId: string;
  answering: MessageRecord | null;
}
/** Asked back by its Undo: the box of its chat takes it when it is there. */
let wanted: KeptRecording | null = null;

/** A recording that didn't go out: it stays a while, with a way back into the chat it was made in and into no other. */
export function keepRecording(one: KeptRecording): void {
  one.recorder.pause();
  // Let go of once the way back is gone
  const forget = window.setTimeout(() => one.recorder.cancel(), 12_000);
  useLannerStore.getState().showNotice('Your recording was not sent', () => {
    window.clearTimeout(forget);
    void goBack(one);
  });
}

async function goBack(one: KeptRecording): Promise<void> {
  const s = useLannerStore.getState();
  s.setOpenChannel(null);
  if (s.activeAccountId !== one.accountId) await s.switchAccount(one.accountId).catch(() => {});
  if (useLannerStore.getState().activeAccountId === one.accountId) await s.selectChat(one.chatId).catch(() => {});
  const now = useLannerStore.getState();
  // Another chat was opened before this one was there, or something is being recorded in it
  if (now.activeAccountId !== one.accountId || now.activeChatId !== one.chatId || now.composer.mode === 'voice') return keepRecording(one);
  if (!chatOf(now, one.chatId)) {
    one.recorder.cancel();
    return now.showNotice('The chat of this recording isn’t here any more');
  }
  wanted?.recorder.cancel();
  wanted = one;
  tell();
}

export function takeRecording(accountId: string | null, chatId: string): KeptRecording | null {
  if (wanted?.accountId !== accountId || wanted.chatId !== chatId) return null;
  const one = wanted;
  wanted = null;
  return one;
}
