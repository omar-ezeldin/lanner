import { afterEach, describe, expect, it } from 'vitest';
import { MockEngine } from './mockEngine';
import type { Call } from './types';

const accountId = 'acc-personal';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Demo calls', () => {
  let engine: MockEngine;
  let seen: Call[];
  const make = () => {
    engine = new MockEngine({ fastTimers: true, disableAutoReply: true });
    seen = [];
    engine.subscribe((e) => e.type === 'call.changed' && seen.push(e.call));
  };
  const last = async (chatId: string) =>
    (await engine.listMessages({ accountId, chatId })).items.at(-1)?.body;
  afterEach(() => engine.destroy());

  it('rings, is answered, and leaves a line in the chat', async () => {
    make();
    const call = await engine.startCall({ accountId, chatId: 'chat-ziad', video: false });
    await wait(80);
    await engine.endCall({ callId: call.id });
    expect(seen.map((c) => c.state)).toEqual(['calling', 'ringing', 'active', 'ended']);
    expect(seen.every((c) => c.demo)).toBe(true);
    expect(await last('chat-ziad')).toBe('Voice call, 0:00 (demo)');
  });

  it('hung up before the answer, it stays over', async () => {
    make();
    const call = await engine.startCall({ accountId, chatId: 'chat-ziad', video: true });
    await engine.endCall({ callId: call.id });
    await wait(80);
    expect(seen.map((c) => c.state)).toEqual(['calling', 'ended']);
    expect(await last('chat-ziad')).toBe('Video call, cancelled (demo)');
  });

  it('one call at a time, and no group calls', async () => {
    make();
    await expect(engine.startCall({ accountId, chatId: 'chat-family', video: false })).rejects.toThrow();
    await engine.startCall({ accountId, chatId: 'chat-ziad', video: false });
    await expect(engine.startCall({ accountId, chatId: 'chat-youssef', video: false })).rejects.toThrow();
  });

  it('an incoming call nobody answers is missed', async () => {
    make();
    await engine.rehearseCall({ accountId, video: false });
    await wait(160);
    expect(seen.at(-1)).toMatchObject({ state: 'ended', endReason: 'missed', incoming: true });
  });
});
