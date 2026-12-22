import { describe, expect, it } from 'vitest';
import { listRows, unreadOf } from '@/lib/communities';
import type { ChatSummary } from '@/transport';

const club = { id: 'club', title: 'Club' };
const chat = (id: string, more: Partial<ChatSummary> = {}) => ({ id, title: id, unreadCount: 0, ...more }) as ChatSummary;
const ids = (chats: ChatSummary[], open = false) => listRows(chats, () => open).map((r) => r.id);

describe('communities in the list', () => {
  const chats = [
    chat('pinned', { community: club, isPinned: true }),
    chat('a', { community: club }),
    chat('someone'),
    chat('b', { community: club }),
  ];

  it('puts its groups under one row, where the newest is', () => {
    expect(ids(chats)).toEqual(['pinned', 'community:club', 'someone']);
    expect(ids(chats, true)).toEqual(['pinned', 'community:club', 'a', 'b', 'someone']);
  });

  it('leaves a single group alone', () => {
    expect(ids([chat('a', { community: club }), chat('someone')])).toEqual(['a', 'someone']);
  });

  it('counts muted groups only when nothing else is new', () => {
    const muted = chat('m', { unreadCount: 40, isMuted: true });
    expect(unreadOf([muted, chat('a', { unreadCount: 2 })])).toEqual({ count: 2, marked: false, quiet: false });
    expect(unreadOf([muted])).toEqual({ count: 40, marked: false, quiet: true });
    expect(unreadOf([chat('a', { markedUnread: true })])).toEqual({ count: 0, marked: true, quiet: false });
  });
});
