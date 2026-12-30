import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initStore, resetStore, useLannerStore } from '@/store/useLannerStore';
import { MockEngine } from '@/transport/mockEngine';
import type { ChatSummary, MessageRecord, TransportEvent } from '@/transport';

const CHAT = 'chat-youssef';
const shown = () => useLannerStore.getState().messagesByChat[CHAT]!;
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('what comes while something else is on its way', () => {
  let engine: MockEngine;
  let tell: (event: Partial<TransportEvent>) => void;
  let accountId: string;

  beforeEach(async () => {
    resetStore();
    engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    await useLannerStore.getState().selectChat(CHAT);
    accountId = useLannerStore.getState().activeAccountId!;
    tell = (event) => (engine as unknown as { emit: (e: unknown) => void }).emit({ accountId, ...event });
  });

  it('a list that was read earlier does not bring an old unread number back', async () => {
    const real = engine.listChats.bind(engine);
    let go = () => {};
    engine.listChats = async (input) => {
      const old = await real(input);
      await new Promise<void>((ok) => (go = ok));
      return old;
    };
    const reading = useLannerStore.getState().setChatFilter('all');
    await settle();
    const chats = useLannerStore.getState().chats;
    const one = chats.find((c) => c.id === CHAT)!;
    const gone = chats.find((c) => c.id !== CHAT)!;
    tell({ type: 'chat.updated', chat: { ...one, unreadCount: 7 } as ChatSummary });
    tell({ type: 'chat.removed', chatId: gone.id });
    go();
    await reading;
    const now = useLannerStore.getState().chats;
    expect(now.find((c) => c.id === CHAT)?.unreadCount).toBe(7);
    expect(now.some((c) => c.id === gone.id)).toBe(false);
    expect(now).toHaveLength(chats.length - 1);
  });

  const at = (id: string, s: number, more: Partial<MessageRecord> = {}): MessageRecord => ({
    ...shown().find((m) => m.kind === 'text')!, id, body: id, reactions: [], replyToMessageId: undefined,
    createdAt: new Date(Date.now() + s * 1000).toISOString(), ...more,
  });
  const last = (n: number) => shown().slice(-n).map((m) => m.id);

  it('a file that left after others wrote stands under them, as it will when the chat is opened again', async () => {
    tell({ type: 'message.created', chatId: CHAT, message: at('file', 1, { fromMe: true, status: 'sending' }) });
    tell({ type: 'message.created', chatId: CHAT, message: at('answer', 30, { fromMe: false }) });
    expect(last(2)).toEqual(['file', 'answer']);
    tell({ type: 'message.updated', chatId: CHAT, message: at('file', 60, { fromMe: true, status: 'sent' }) });
    expect(last(2)).toEqual(['answer', 'file']);
  });

  it('your own takes the time the engine gives it, under what came meanwhile', async () => {
    const real = engine.sendMessage.bind(engine);
    let go = () => {};
    engine.sendMessage = async (input) => {
      await new Promise<void>((ok) => (go = ok));
      return real(input);
    };
    const sending = useLannerStore.getState().sendMessage('mine');
    const id = shown().at(-1)!.id;
    await settle();
    tell({ type: 'message.created', chatId: CHAT, message: at('theirs', 0) });
    await settle();
    go();
    await sending;
    expect(last(2)).toEqual(['theirs', id]);
  });

  it('one that comes late stands where it was written', () => {
    tell({ type: 'message.created', chatId: CHAT, message: at('a', 10) });
    tell({ type: 'message.created', chatId: CHAT, message: at('c', 30) });
    tell({ type: 'message.created', chatId: CHAT, message: at('b', 20) });
    expect(last(3)).toEqual(['a', 'b', 'c']);
  });

  it('a voice message stops when its chat is deleted', () => {
    useLannerStore.setState((p) => ({ voicePlayback: { ...p.voicePlayback, activeMessageId: 'v', note: { ...at('v', 0), chatId: CHAT } as never, isPlaying: true } }));
    tell({ type: 'chat.removed', chatId: CHAT });
    expect(useLannerStore.getState().voicePlayback).toMatchObject({ activeMessageId: null, note: null, isPlaying: false });
  });

  it('of the same second, what came first stands first', () => {
    const when = { createdAt: new Date(Date.now() + 5000).toISOString() };
    for (const id of ['x', 'y', 'z']) tell({ type: 'message.created', chatId: CHAT, message: at(id, 5, when) });
    tell({ type: 'message.updated', chatId: CHAT, message: at('x', 5, { ...when, body: 'changed' }) });
    expect(last(3)).toEqual(['x', 'y', 'z']);
  });

  /** The open chat is read again, and `go` lets the answer come. */
  const readingAgain = async () => {
    const real = engine.listMessages.bind(engine);
    let go = () => {};
    engine.listMessages = async (input) => {
      const old = await real(input);
      await new Promise<void>((ok) => (go = ok));
      return old;
    };
    const reading = useLannerStore.getState().selectChat(CHAT);
    await settle();
    return async () => {
      go();
      await reading;
    };
  };

  it('what comes while the chat is read stands at its time, and nothing is dropped', async () => {
    const newest = shown().at(-1)!;
    const done = await readingAgain();
    tell({ type: 'message.created', chatId: CHAT, message: { ...at('late', 0), createdAt: new Date(Date.parse(newest.createdAt) - 1).toISOString() } });
    tell({ type: 'message.created', chatId: CHAT, message: at('c', 30) });
    tell({ type: 'message.created', chatId: CHAT, message: at('b', 20) });
    await done();
    expect(last(4)).toEqual(['late', newest.id, 'b', 'c']);
  });

  it('the line stands above the oldest of the new ones', () => {
    const looking = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    tell({ type: 'message.created', chatId: CHAT, message: at('c', 30) });
    tell({ type: 'message.created', chatId: CHAT, message: at('b', 20) });
    expect(useLannerStore.getState().newFrom).toMatchObject({ id: 'b', count: 2 });
    looking.mockRestore();
  });

  it('a list that was read earlier does not take ticks back', async () => {
    const real = engine.listChats.bind(engine);
    const one = useLannerStore.getState().chats.find((c) => c.lastMessage?.fromMe && c.lastMessage.status !== 'failed')!;
    let go = () => {};
    engine.listChats = async (input) => {
      const old = await real(input);
      await new Promise<void>((ok) => (go = ok));
      return { ...old, items: old.items.map((c) => (c.id === one.id ? { ...c, lastMessage: { ...c.lastMessage!, status: 'sent' as const } } : c)) };
    };
    const reading = useLannerStore.getState().setChatFilter('all');
    await settle();
    tell({ type: 'message.status', chatId: one.id, messageId: one.lastMessage!.id, status: 'read' });
    go();
    await reading;
    expect(useLannerStore.getState().chats.find((c) => c.id === one.id)?.lastMessage?.status).toBe('read');
  });

  it('what was written before the restart is there in a chat the filter leaves out', async () => {
    const other = useLannerStore.getState().chats.find((c) => c.id !== CHAT && !c.draftText)!.id;
    const real = engine.getChat.bind(engine);
    engine.getChat = async (input) => ({ ...(await real(input)), draftText: 'from yesterday' });
    useLannerStore.setState((s) => ({ chats: s.chats.filter((c) => c.id !== other) }));
    await useLannerStore.getState().selectChat(other);
    expect(useLannerStore.getState().composer.draftByChat[other]).toBe('from yesterday');
  });

  it('a message older than all, heard while a whole chat is read again, stands there once', async () => {
    const first = shown()[0]!;
    const real = engine.listMessages.bind(engine);
    let go = () => {};
    engine.listMessages = async (input) => {
      const page = await real(input);
      await new Promise<void>((ok) => (go = ok));
      return { ...page, prevCursor: undefined };
    };
    const reading = useLannerStore.getState().selectChat(CHAT);
    await settle();
    tell({ type: 'message.created', chatId: CHAT, message: { ...at('old', 0), createdAt: new Date(Date.parse(first.createdAt) - 1000).toISOString() } });
    go();
    await reading;
    expect(shown().filter((m) => m.id === 'old')).toHaveLength(1);
  });
});
