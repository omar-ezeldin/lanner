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

  it('puts a saved draft back into the box, once', async () => {
    const accountId = useLannerStore.getState().activeAccountId!;
    await engine.saveDraft({ accountId, chatId: 'chat-ziad', text: 'from yesterday' });
    useLannerStore.setState({ chats: (await engine.listChats({ accountId, filter: 'all' })).items });
    const box = () => useLannerStore.getState().composer.draftByChat['chat-ziad'];
    await useLannerStore.getState().selectChat('chat-ziad');
    expect(box()).toBe('from yesterday');
    // Taken out by hand: the old text in the list doesn't bring it back
    useLannerStore.getState().setDraft('chat-ziad', '');
    await useLannerStore.getState().selectChat(CHAT);
    await useLannerStore.getState().selectChat('chat-ziad');
    expect(box()).toBeUndefined();
  });

  const emit = (e: object) => (engine as unknown as { emit: (e: object) => void }).emit(e);
  const from = (n: number, extra: object = {}) => ({
    ...list()[0]!, id: `n${n}`, fromMe: false, status: 'delivered' as const, body: `n${n}`, media: undefined,
    createdAt: new Date(Date.UTC(2026, 11, 1) + n * 60_000).toISOString(), ...extra,
  });

  it('keeps what is loaded further up when everything is read again', async () => {
    const accountId = useLannerStore.getState().activeAccountId!;
    const all = Array.from({ length: 300 }, (_, n) => from(n));
    useLannerStore.setState((s) => ({ messagesByChat: { ...s.messagesByChat, [CHAT]: all }, olderByChat: { ...s.olderByChat, [CHAT]: 'further' } }));
    const news = [...all.slice(-199), from(300)];
    vi.spyOn(engine, 'listMessages').mockResolvedValue({ items: news, prevCursor: 'here' });
    emit({ type: 'chats.changed', accountId });
    await vi.waitFor(() => expect(list().at(-1)!.id).toBe('n300'), { timeout: 3000 });
    expect(list()).toHaveLength(301);
    expect(useLannerStore.getState().olderByChat[CHAT]).toBe('further');
    // Too much has come in meanwhile: a gap would be worse
    const later = Array.from({ length: 200 }, (_, n) => from(n + 900));
    vi.spyOn(engine, 'listMessages').mockResolvedValue({ items: later, prevCursor: 'there' });
    emit({ type: 'chats.changed', accountId });
    await vi.waitFor(() => expect(list()).toHaveLength(200), { timeout: 3000 });
    expect(useLannerStore.getState().olderByChat[CHAT]).toBe('there');
  });

  it('shows what comes in while the chat is being loaded', async () => {
    const accountId = useLannerStore.getState().activeAccountId!;
    const [old, late] = [from(1, { chatId: 'chat-ziad' }), from(2, { chatId: 'chat-ziad' })];
    vi.spyOn(engine, 'listMessages').mockResolvedValue({ items: [old], prevCursor: undefined });
    let media = (_: { items: [] }) => {};
    vi.spyOn(engine, 'listMedia').mockImplementation(() => new Promise((go) => (media = go)));
    const open = useLannerStore.getState().selectChat('chat-ziad');
    await vi.waitFor(() => expect(engine.listMedia).toHaveBeenCalled());
    emit({ type: 'message.created', accountId, chatId: 'chat-ziad', message: late });
    emit({ type: 'message.updated', accountId, chatId: 'chat-ziad', message: { ...old, body: 'changed' } });
    media({ items: [] });
    await open;
    expect(useLannerStore.getState().messagesByChat['chat-ziad']!.map((m) => m.body)).toEqual(['changed', 'n2']);
  });

  const file = { kind: 'document' as const, mimeType: 'application/zip', fileName: 'a.zip', sizeBytes: 9, fullUrl: 'blob:here' };
  const OTHER = 'chat-ziad';

  it('never takes the reply of the chat that is open now into another one', async () => {
    const out = vi.spyOn(engine, 'sendMessage');
    await useLannerStore.getState().selectChat(OTHER);
    const target = useLannerStore.getState().messagesByChat[OTHER]!.at(-1)!;
    useLannerStore.getState().setComposerMode('reply', target);
    await useLannerStore.getState().sendMessage('', { kind: 'document', media: file, chatId: CHAT, keepDraft: true });
    expect(out.mock.calls[0]![0].chatId).toBe(CHAT);
    expect(out.mock.calls[0]![0].replyToMessageId).toBeUndefined();
    expect(useLannerStore.getState().composer).toMatchObject({ mode: 'reply', targetMessage: { id: target.id } });
    // Nor does it change a message there
    const edit = vi.spyOn(engine, 'editMessage');
    useLannerStore.getState().setComposerMode('edit', target);
    await useLannerStore.getState().sendMessage('', { kind: 'document', media: file, chatId: CHAT, keepDraft: true });
    expect(edit).not.toHaveBeenCalled();
    expect(useLannerStore.getState().composer).toMatchObject({ mode: 'edit', targetMessage: { id: target.id } });
  });

  it('goes out from the account it was sent with', async () => {
    const out = vi.spyOn(engine, 'sendMessage');
    const { accounts, activeAccountId } = useLannerStore.getState();
    await useLannerStore.getState().switchAccount(accounts.find((a) => a.id !== activeAccountId)!.id);
    await useLannerStore.getState().sendMessage('', { kind: 'document', media: file, accountId: activeAccountId!, chatId: CHAT, keepDraft: true });
    expect(out.mock.calls[0]![0]).toMatchObject({ accountId: activeAccountId, chatId: CHAT });
  });

  it('forwards to those who are left, and to nobody twice', async () => {
    const out: string[] = [];
    let broken = true;
    engine.sendMessage = ({ chatId, body }) => {
      if (broken && chatId === OTHER && body === 'two') return Promise.reject(new Error('gone'));
      out.push(`${chatId} ${body}`);
      return Promise.resolve(list()[0]!);
    };
    const to = [CHAT, OTHER, 'chat-family'].map((id) => ({ id, title: id }));
    const messages = [{ kind: 'text' as const, body: 'one' }, { kind: 'text' as const, body: 'two' }];
    const done = new Map<string, number>();
    await expect(useLannerStore.getState().sendToChats(to, messages, done)).rejects.toThrow();
    broken = false;
    await useLannerStore.getState().sendToChats(to, messages, done);
    expect([...out].sort()).toEqual([CHAT, OTHER, 'chat-family'].flatMap((id) => [`${id} one`, `${id} two`]).sort());
  });

  it('knows the files of what was sent from elsewhere', async () => {
    const look = vi.spyOn(engine, 'listMedia');
    const media = { mediaId: 'from-phone', kind: 'image' as const, mimeType: 'image/jpeg', sizeBytes: 1 };
    const message = { ...list()[0]!, id: 'from-phone', fromMe: true, kind: 'image' as const, media };
    (engine as unknown as { emit: (e: object) => void }).emit({ type: 'message.created', accountId: message.accountId, chatId: CHAT, message });
    expect(look).toHaveBeenCalled();
  });
});

describe('files of a chat', () => {
  let engine: MockEngine;
  beforeEach(async () => {
    resetStore();
    engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
  });

  it('opens a chat whose files can’t be listed', async () => {
    vi.spyOn(engine, 'listMedia').mockRejectedValue(new Error('too much'));
    await useLannerStore.getState().selectChat('chat-ziad');
    expect(useLannerStore.getState().messagesByChat['chat-ziad']?.length).toBeGreaterThan(0);
  });

  it('doesn’t read the files of a chat that isn’t open', async () => {
    const { chats, activeChatId, activeAccountId } = useLannerStore.getState();
    const other = chats.find((c) => c.id !== activeChatId)!;
    const look = vi.spyOn(engine, 'listMedia');
    const message = { ...other.lastMessage!, id: 'x', kind: 'image' as const, media: { mediaId: 'x', kind: 'image' as const, mimeType: 'image/jpeg', sizeBytes: 1 } };
    for (const type of ['message.created', 'message.updated'])
      (engine as unknown as { emit: (e: object) => void }).emit({ type, accountId: activeAccountId, chatId: other.id, message });
    expect(look).not.toHaveBeenCalled();
  });

  it('takes a photo that was taken back out of the chat’s files', () => {
    const { activeChatId, activeAccountId, messagesByChat } = useLannerStore.getState();
    const old = messagesByChat[activeChatId!]![0]!;
    useLannerStore.setState({ mediaByChat: { [activeChatId!]: [{ mediaId: 'p', messageId: old.id, chatId: activeChatId!, category: 'media', kind: 'image', createdAt: old.createdAt }] } });
    (engine as unknown as { emit: (e: object) => void }).emit({ type: 'message.deleted', accountId: activeAccountId, chatId: activeChatId, messageId: old.id, scope: 'everyone', message: { ...old, deleted: true, media: undefined } });
    expect(useLannerStore.getState().mediaByChat[activeChatId!]).toEqual([]);
  });

  it('a file leaves the half-written words saved, and archived groups can be forwarded to', async () => {
    const send = vi.spyOn(engine, 'sendMessage');
    await useLannerStore.getState().sendMessage('', { kind: 'document', keepDraft: true, media: { kind: 'document', mimeType: 'application/zip', fileName: 'a.zip', sizeBytes: 1, fullUrl: 'blob:x' } });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ keepDraft: true }));
    const group = useLannerStore.getState().chats.find((c) => c.isGroup && !c.adminsOnly && !c.hasLeft)!;
    await engine.toggleArchive({ accountId: useLannerStore.getState().activeAccountId!, chatId: group.id, archived: true });
    expect((await useLannerStore.getState().listRecipients()).map((c) => c.id)).toContain(group.id);
  });

  it('plays a sound that came as a file', () => {
    const { activeChatId, messagesByChat } = useLannerStore.getState();
    const old = messagesByChat[activeChatId!]![0]!;
    const song = { ...old, id: 'song', kind: 'document' as const, voiceNote: undefined, media: { mediaId: 's', kind: 'document' as const, mimeType: 'audio/mpeg', fileName: 'a.mp3', fullUrl: 'mock://a.mp3', sizeBytes: 1 } };
    useLannerStore.setState({ messagesByChat: { ...messagesByChat, [activeChatId!]: [old, song] } });
    useLannerStore.getState().toggleVoicePlayback('song');
    expect(useLannerStore.getState().voicePlayback).toMatchObject({ activeMessageId: 'song', isPlaying: true, note: { voiceNote: { url: 'mock://a.mp3' } } });
    useLannerStore.getState().voiceLasts(2400);
    expect(useLannerStore.getState().voicePlayback.note?.voiceNote?.durationMs).toBe(2400);
  });
});

it('lets a recording become the answer instead of throwing it away', async () => {
  resetStore();
  await initStore(new MockEngine({ fastTimers: true, disableAutoReply: true }));
  const { setComposerMode, messagesByChat, activeChatId } = useLannerStore.getState();
  const last = messagesByChat[activeChatId!]!.at(-1)!;
  setComposerMode('voice');
  setComposerMode('reply', last);
  expect(useLannerStore.getState().composer).toMatchObject({ mode: 'voice', targetMessage: { id: last.id } });
  setComposerMode('edit', last);
  expect(useLannerStore.getState().composer.mode).toBe('voice');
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
