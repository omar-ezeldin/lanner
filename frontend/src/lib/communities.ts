import type { ChatCommunity, ChatFilter, ChatSummary } from '@/transport';

export type ListRow =
  | { kind: 'chat'; id: string; chat: ChatSummary; inside: boolean }
  | { kind: 'community'; id: string; community: ChatCommunity; chats: ChatSummary[]; open: boolean };

export const communityRowId = (communityId: string) => `community:${communityId}`;

/** Other filters and the archive are about single chats, so there a group stands alone. */
export const groupsCommunities = (filter: ChatFilter) => filter === 'all' || filter === 'groups';

/**
 * The chat list with the groups of a community under one row, which stands where
 * the newest of them would. One group alone needs no row above it, and a pinned
 * one stays where it was pinned.
 */
export function listRows(chats: ChatSummary[], isOpen: (communityId: string) => boolean): ListRow[] {
  const groups = new Map<string, ChatSummary[]>();
  for (const chat of chats) {
    if (!chat.community || chat.isPinned) continue;
    const list = groups.get(chat.community.id);
    if (list) list.push(chat);
    else groups.set(chat.community.id, [chat]);
  }
  const done = new Set<string>();
  const rows: ListRow[] = [];
  for (const chat of chats) {
    const community = chat.isPinned ? undefined : chat.community;
    const list = community && groups.get(community.id);
    if (!community || !list || list.length < 2) {
      rows.push({ kind: 'chat', id: chat.id, chat, inside: false });
      continue;
    }
    if (done.has(community.id)) continue;
    done.add(community.id);
    const open = isOpen(community.id);
    rows.push({ kind: 'community', id: communityRowId(community.id), community, chats: list, open });
    if (open) for (const c of list) rows.push({ kind: 'chat', id: c.id, chat: c, inside: true });
  }
  return rows;
}

/** Unread in all of them together. Muted groups count only when nothing else is new. */
export function unreadOf(chats: ChatSummary[]): { count: number; marked: boolean; quiet: boolean } {
  const isNew = (c: ChatSummary) => c.unreadCount > 0 || Boolean(c.markedUnread);
  const loud = chats.filter((c) => !c.isMuted && isNew(c));
  const from = loud.length > 0 ? loud : chats.filter(isNew);
  const count = from.reduce((sum, c) => sum + c.unreadCount, 0);
  return { count, marked: from.length > 0 && count === 0, quiet: loud.length === 0 };
}

const KEY = 'lanner.open-communities';

/** By account and community, so one account's list never opens the other's. */
export const openKey = (accountId: string | null, communityId: string) => `${accountId ?? ''}/${communityId}`;

export function savedOpenCommunities(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

export function saveOpenCommunities(keys: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(keys));
  } catch {
    // Private window: it lasts until the page is closed
  }
}
