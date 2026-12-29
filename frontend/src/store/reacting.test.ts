import { beforeEach, describe, expect, it } from 'vitest';
import { initStore, resetStore, useLannerStore } from '@/store/useLannerStore';
import { MockEngine } from '@/transport/mockEngine';

const CHAT = 'chat-youssef';
const list = () => useLannerStore.getState().messagesByChat[CHAT]!;

describe('reacting', () => {
  let engine: MockEngine;
  let id: string;
  /** Lets the first waiting call through, or refuses it. */
  let calls: Array<{ emoji: string; go: () => void; refuse: () => void }>;
  const mine = () => list().find((m) => m.id === id)!.reactions.filter((r) => r.fromMe).map((r) => r.emoji);
  const settle = () => new Promise((r) => setTimeout(r, 5));

  beforeEach(async () => {
    resetStore();
    engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    await initStore(engine);
    await useLannerStore.getState().selectChat(CHAT);
    id = list().find((m) => !m.deleted && !m.reactions.some((r) => r.fromMe))!.id;
    calls = [];
    const real = engine.toggleReaction.bind(engine);
    engine.toggleReaction = (input) =>
      new Promise((ok, no) => calls.push({ emoji: input.emoji, go: () => void real(input).then(ok, no), refuse: () => no(new Error('offline')) }));
  });

  it('shows it before WhatsApp has answered', async () => {
    const sending = useLannerStore.getState().toggleReaction(CHAT, id, '👍');
    expect(mine()).toEqual(['👍']);
    calls[0]!.go();
    await sending;
    expect(mine()).toEqual(['👍']);
    expect(calls).toHaveLength(1);
  });

  it('takes it back when it was not sent', async () => {
    const sending = useLannerStore.getState().toggleReaction(CHAT, id, '👍');
    calls[0]!.refuse();
    await sending;
    expect(mine()).toEqual([]);
    expect(useLannerStore.getState().notice?.text).toMatch(/wasn’t sent/);
  });

  it('sends only the last of many, and an answer in between changes nothing on screen', async () => {
    const { toggleReaction } = useLannerStore.getState();
    const sending = toggleReaction(CHAT, id, '👍');
    void toggleReaction(CHAT, id, '😂');
    void toggleReaction(CHAT, id, '❤️');
    expect(mine()).toEqual(['❤️']);
    calls[0]!.go();
    await settle();
    expect(mine()).toEqual(['❤️']);
    calls[1]!.go();
    await sending;
    expect(calls.map((c) => c.emoji)).toEqual(['👍', '❤️']);
    expect(mine()).toEqual(['❤️']);
  });

  it('pressed and pressed again is none', async () => {
    const { toggleReaction } = useLannerStore.getState();
    const sending = toggleReaction(CHAT, id, '👍');
    void toggleReaction(CHAT, id, '👍');
    expect(mine()).toEqual([]);
    calls[0]!.go();
    await settle();
    calls[1]!.go();
    await sending;
    expect(calls.map((c) => c.emoji)).toEqual(['👍', '👍']);
    expect(mine()).toEqual([]);
  });
});
