import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canOpen } from '@/lib/openable';
import { findPeople, mentionsIn, pairOf } from '@/lib/suggest';
import { initStore, resetStore, useLannerStore } from '@/store/useLannerStore';
import { LannerTransportError } from '@/transport';
import { MockEngine } from '@/transport/mockEngine';

const CHAT = 'chat-youssef';
const list = () => useLannerStore.getState().messagesByChat[CHAT]!;

describe('sending', () => {
  let engine: MockEngine;
  beforeEach(async () => {
    resetStore();
    engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    await useLannerStore.getState().selectChat(CHAT);
  });

  it('shows text with the key press and once', async () => {
    const before = list().length;
    useLannerStore.getState().setDraft(CHAT, 'hello');
    const sending = useLannerStore.getState().sendMessage('hello');
    expect(list()).toHaveLength(before + 1);
    expect(list().at(-1)).toMatchObject({ body: 'hello', status: 'sending' });
    expect(useLannerStore.getState().composer.draftByChat[CHAT]).toBeUndefined();
    // The next one is begun before the answer is there
    useLannerStore.getState().setDraft(CHAT, 'next');
    const sent = await sending;
    expect(list()).toHaveLength(before + 1);
    expect(list().at(-1)!.id).toBe(sent!.id);
    expect(useLannerStore.getState().composer.draftByChat[CHAT]).toBe('next');
  });

  it('shows a file at once, from this window, and how much of it has gone out', async () => {
    const before = list().length;
    const emit = (e: object) => (engine as unknown as { emit: (e: object) => void }).emit(e);
    const media = { kind: 'document' as const, mimeType: 'application/zip', fileName: 'a.zip', sizeBytes: 9, fullUrl: 'blob:here' };
    const sending = useLannerStore.getState().sendMessage('', { kind: 'document', media });
    expect(list()).toHaveLength(before + 1);
    const { id, accountId } = list().at(-1)!;
    expect(list().at(-1)).toMatchObject({ kind: 'document', status: 'sending', media: { fullUrl: 'blob:here' } });
    await sending;
    expect(list()).toHaveLength(before + 1);
    emit({ type: 'message.progress', accountId, chatId: CHAT, messageId: id, progress: 40 });
    expect(useLannerStore.getState().uploads[id]).toBe(40);
  });

  it('takes it back when it never left', async () => {
    const before = list().length;
    engine.sendMessage = () => Promise.reject(new LannerTransportError({ code: 'STORAGE', message: 'no', retryable: true }));
    const target = list()[0]!;
    useLannerStore.getState().setComposerMode('reply', target);
    await expect(useLannerStore.getState().sendMessage('hello')).rejects.toThrow();
    expect(list()).toHaveLength(before);
    expect(useLannerStore.getState().composer).toMatchObject({ mode: 'reply', targetMessage: { id: target.id } });
  });

  it('knows the files of what was sent from elsewhere', async () => {
    const look = vi.spyOn(engine, 'listMedia');
    const media = { mediaId: 'from-phone', kind: 'image' as const, mimeType: 'image/jpeg', sizeBytes: 1 };
    const message = { ...list()[0]!, id: 'from-phone', fromMe: true, kind: 'image' as const, media };
    (engine as unknown as { emit: (e: object) => void }).emit({ type: 'message.created', accountId: message.accountId, chatId: CHAT, message });
    expect(look).toHaveBeenCalled();
  });
});

describe('names in a chat of two', () => {
  const chat = { id: 'z', title: 'Ziad Hany', isGroup: false } as Parameters<typeof pairOf>[0];
  const pair = pairOf(chat, 'Mona Adel');
  it('offers both and nobody else', () => {
    expect(findPeople(pair, '', [], true).map((p) => p.id)).toEqual(['z', 'me']);
    expect(findPeople(pair, 'cld', [], true)).toEqual([]);
    expect(findPeople(pair, 'all', [], true)).toEqual([]);
    expect(mentionsIn('ask @Ziad Hany and @cld', pair, [], true)).toEqual([{ id: 'z', name: 'Ziad Hany' }]);
    expect(pairOf({ ...chat, isGroup: true }, 'x')).toEqual([]);
  });
});

it('opens documents, never programs', () => {
  expect(canOpen('Plan.PDF', undefined)).toBe(true);
  expect(canOpen(undefined, 'image/jpeg')).toBe(true);
  for (const name of ['photo.pdf.exe', 'a.lnk', 'a.js', 'photo\u202Efdp.exe', 'a.exe. ', 'a.docm', 'pdf']) expect(canOpen(name, 'application/pdf')).toBe(false);
});

it('never calls a list empty that was not asked for yet', async () => {
  resetStore();
  const engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
  const asked = engine.listChats.bind(engine);
  let give = () => {};
  engine.listChats = async (input) => {
    await new Promise<void>((done) => (give = done));
    return asked(input);
  };
  const started = initStore(engine);
  await vi.waitFor(() => expect(useLannerStore.getState().initialized).toBe(true));
  expect(useLannerStore.getState()).toMatchObject({ chats: [], chatsKnown: false });
  await vi.waitFor(() => { give(); expect(useLannerStore.getState().chatsKnown).toBe(true); });
  await started;
});
