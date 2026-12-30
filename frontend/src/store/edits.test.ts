import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initStore, resetStore, useLannerStore } from '@/store/useLannerStore';
import { MockEngine } from '@/transport/mockEngine';
import type { ChatDetails, MessageRecord } from '@/transport';

const CHAT = 'chat-youssef';
const s = () => useLannerStore.getState();
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('a change to an old message', () => {
  let engine: MockEngine;
  let mine: MessageRecord;
  let other: string;
  let answer: { go: () => void; refuse: () => void };

  beforeEach(async () => {
    resetStore();
    engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    await s().selectChat(CHAT);
    mine = s().messagesByChat[CHAT]!.find((m) => m.fromMe && m.kind === 'text' && !m.deleted)!;
    other = s().chats.find((c) => c.id !== CHAT)!.id;
    const real = engine.editMessage.bind(engine);
    engine.editMessage = (input) =>
      new Promise((ok, no) => (answer = { go: () => void real(input).then(ok, no), refuse: () => no(new Error('offline')) }));
  });

  const begin = () => {
    s().setDraft(CHAT, 'half a message');
    s().setComposerMode('edit', mine);
    s().setDraft(CHAT, 'better');
    return s().sendMessage('better');
  };

  it('leaves the draft from before alone when another chat is opened meanwhile', async () => {
    const editing = begin();
    await s().selectChat(other);
    answer.go();
    await editing;
    expect(s().composer.draftByChat[CHAT]).toBe('half a message');
  });

  it('gives the draft from before back when nobody left', async () => {
    const editing = begin();
    answer.go();
    await editing;
    expect(s().composer.draftByChat[CHAT]).toBe('half a message');
    expect(s().composer.mode).toBe('idle');
  });

  it('empties the box when there was no draft', async () => {
    s().setComposerMode('edit', mine);
    s().setDraft(CHAT, 'better');
    const editing = s().sendMessage('better');
    answer.go();
    await editing;
    expect(s().composer.draftByChat[CHAT]).toBeUndefined();
  });

  it('leaves what was begun since alone', async () => {
    const editing = begin();
    s().setComposerMode('idle');
    s().setDraft(CHAT, 'something new');
    answer.go();
    await editing;
    expect(s().composer.draftByChat[CHAT]).toBe('something new');
  });
});

describe('older messages', () => {
  it('waits for the ones that are being loaded already, on the way to one of them', async () => {
    resetStore();
    const engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    await s().selectChat(CHAT);
    const [first, ...rest] = s().messagesByChat[CHAT]!;
    useLannerStore.setState((p) => ({ messagesByChat: { ...p.messagesByChat, [CHAT]: rest }, olderByChat: { ...p.olderByChat, [CHAT]: 'more' } }));
    let go = () => {};
    engine.listMessages = () => new Promise((ok) => (go = () => ok({ items: [first!] })));
    void s().loadOlder(CHAT);
    const there = s().loadUntil(CHAT, first!.id);
    await settle();
    go();
    expect(await there).toBe(true);
  });
});

describe('the open chat, when the list is filtered and it is not in it', () => {
  it('is read when the window comes to the front', async () => {
    resetStore();
    const engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    await s().selectChat(CHAT);
    await settle();
    useLannerStore.setState((p) => ({
      chats: p.chats.filter((c) => c.id !== CHAT),
      chatDetailsById: { ...p.chatDetailsById, [CHAT]: { ...p.chatDetailsById[CHAT], unreadCount: 2 } as ChatDetails },
    }));
    const read = vi.spyOn(engine, 'markRead');
    window.dispatchEvent(new Event('focus'));
    expect(read).toHaveBeenCalledOnce();
  });
});
