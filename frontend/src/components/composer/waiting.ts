import type { Attached } from '@/lib/attached';
import type { Recorder } from '@/lib/recorder';
import { chatOf, DELETE_UNDO_MS, useLannerStore } from '@/store/useLannerStore';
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

/** As many files as there is room for, and all words. */
export function takeUnsent(accountId: string, chatId: string, room: number) {
  const place = placeOf(accountId, chatId);
  const all = unsent.get(place);
  if (!all) return null;
  const files = all.files.slice(0, Math.max(0, room));
  const left = all.files.slice(files.length);
  if (left.length || all.changes.length) unsent.set(place, { files: left, text: '', changes: all.changes });
  else unsent.delete(place);
  return { files, text: all.text };
}

export const waitingChange = (accountId: string, chatId: string) => unsent.get(placeOf(accountId, chatId))?.changes[0]?.message.id;

export function takeChange(accountId: string, chatId: string, messageId: string) {
  const all = unsent.get(placeOf(accountId, chatId));
  const change = all?.changes.find((c) => c.message.id === messageId);
  if (all && change) {
    all.changes = all.changes.filter((c) => c !== change);
    if (!all.changes.length && !all.files.length && !all.text) unsent.delete(placeOf(accountId, chatId));
  }
  return change;
}

let asked: { accountId: string; chatId: string; messageId: string } | null = null;
/**
 * A change that wasn't made never opens by itself while its chat is: the next words would go into the old message.
 * It opens with this button, or when the chat is opened.
 */
export function offerChange(accountId: string, chatId: string, messageId: string, text: string): void {
  useLannerStore.getState().showNotice(text, undefined, {
    label: 'Edit again',
    run: () => {
      const s = useLannerStore.getState();
      if (s.activeAccountId !== accountId) return;
      asked = { accountId, chatId, messageId };
      s.callChat();
      if (s.activeChatId !== chatId) void s.selectChat(chatId).catch(() => {});
      tell();
    },
  });
}
export function askedChange(accountId: string, chatId: string): string | null {
  if (asked?.accountId !== accountId || asked.chatId !== chatId) return null;
  const { messageId } = asked;
  asked = null;
  return messageId;
}

export interface KeptRecording {
  recorder: Recorder;
  accountId: string;
  chatId: string;
  answering: MessageRecord | null;
  /** To be heard only once: that must not get lost on the way. */
  once?: boolean;
}
/** Asked back by its Undo: the box of its chat takes it when it is there. */
let wanted: KeptRecording | null = null;

/** A recording that didn't go out: it stays a while, with a way back into the chat it was made in and into no other. */
export function keepRecording(one: KeptRecording): void {
  one.recorder.pause();
  offerRecording(one);
}

/** The notice is the only way back: when something else takes its place, it comes once more after that. */
function offerRecording(one: KeptRecording): void {
  let settled = false;
  let displaced = false;
  const since = Date.now();
  useLannerStore.getState().showNotice('Your recording was not sent', () => {
    settled = true;
    stop();
    void goBack(one);
  });
  const mine = useLannerStore.getState().notice?.id;
  const stop = useLannerStore.subscribe(({ notice, accounts }) => {
    if (!accounts.some((a) => a.id === one.accountId)) {
      stop();
      one.recorder.cancel();
      return;
    }
    if (notice?.id === mine) return;
    if (notice) displaced = true;
    else {
      stop();
      // Its button hides the notice before it does its work
      window.setTimeout(() => {
        if (settled) return;
        if (displaced || Date.now() - since < DELETE_UNDO_MS - 500) offerRecording(one);
        else window.setTimeout(() => settled || one.recorder.cancel(), 1500);
      });
    }
  });
}

async function goBack(one: KeptRecording): Promise<void> {
  const s = useLannerStore.getState();
  s.callChat();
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
