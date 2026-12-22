import { afterEach, describe, expect, it } from 'vitest';
import { MockEngine } from './mockEngine';

const accountId = 'acc-personal';

describe('What the menus do', () => {
  let engine: MockEngine;
  const make = () => (engine = new MockEngine({ fastTimers: true, disableAutoReply: true }));
  afterEach(() => engine.destroy());
  const ids = async (filter: Parameters<MockEngine['listChats']>[0]['filter'], account = accountId) =>
    (await engine.listChats({ accountId: account, filter })).items.map((c) => c.id);

  it('lists favorites and labels, only in their own account', async () => {
    make();
    await engine.updateChat({ accountId, chatId: 'chat-ziad', change: { isFavorite: true, labels: ['Lab'] } });
    expect(await ids('favorites')).toEqual(['chat-ziad']);
    expect(await ids('label:Lab')).toEqual(['chat-ziad']);
    expect(await ids('label:Lab', 'acc-work')).toEqual([]);
  });

  it('marked as unread until it is read', async () => {
    make();
    await engine.updateChat({ accountId, chatId: 'chat-youssef', change: { markedUnread: true } });
    expect(await ids('unread')).toContain('chat-youssef');
    await engine.markRead({ accountId, chatId: 'chat-youssef' });
    expect(await ids('unread')).not.toContain('chat-youssef');
  });

  it('nothing goes to a blocked person or a group that was left', async () => {
    make();
    const send = (chatId: string) => engine.sendMessage({ accountId, chatId, kind: 'text', body: 'hi' });
    await engine.updateChat({ accountId, chatId: 'chat-ziad', change: { isBlocked: true } });
    await expect(send('chat-ziad')).rejects.toThrow();
    await engine.leaveGroup({ accountId, chatId: 'chat-family' });
    await expect(send('chat-family')).rejects.toThrow();
  });

  it('clears a chat and keeps it, deletes a chat and says so', async () => {
    make();
    const removed: string[] = [];
    engine.subscribe((e) => e.type === 'chat.removed' && removed.push(e.chatId));
    await engine.clearChat({ accountId, chatId: 'chat-ziad' });
    expect((await engine.listMessages({ accountId, chatId: 'chat-ziad' })).items).toEqual([]);
    expect(await ids('all')).toContain('chat-ziad');
    await engine.deleteChat({ accountId, chatId: 'chat-ziad' });
    expect(await ids('all')).not.toContain('chat-ziad');
    expect(removed).toEqual(['chat-ziad']);
  });

  it('pins one message at a time', async () => {
    make();
    const list = async () => (await engine.listMessages({ accountId, chatId: 'chat-family' })).items;
    const [a, b] = await list();
    await engine.pinMessage({ accountId, chatId: 'chat-family', messageId: a!.id, pinned: true });
    await engine.pinMessage({ accountId, chatId: 'chat-family', messageId: b!.id, pinned: true });
    expect((await list()).filter((m) => m.isPinned).map((m) => m.id)).toEqual([b!.id]);
  });
});
