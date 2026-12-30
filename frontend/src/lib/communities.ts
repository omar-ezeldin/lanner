import { isMoved, sortKey, type Moves } from '@/lib/moved';
import type { ChatCommunity, ChatFilter, ChatSummary } from '@/transport';

/** Where a row stands: what it is sorted by, and when its newest message came. */
interface Placed {
  id: string;
  key: number;
  time: number;
  moved: boolean;
}

export type ListRow = Placed &
  (
    | { kind: 'chat'; chat: ChatSummary; inside: boolean }
    | { kind: 'community'; community: ChatCommunity; chats: ChatSummary[]; open: boolean }
  );

export const communityRowId = (communityId: string) => `community:${communityId}`;

/** Other filters and the archive are about single chats, so there a group stands alone. */
export const groupsCommunities = (filter: ChatFilter) => filter === 'all' || filter === 'groups';

const timeOf = (chat: ChatSummary) => Date.parse(chat.lastActivityAt) || 0;

/**
 * The chat list with the groups of a community under one row, which stands where
 * the newest of them would. One group alone needs no row above it, and a pinned
 * one stays where it was pinned. What was moved by hand stands where it was put.
 */
export function listRows(
  chats: ChatSummary[],
  isOpen: (communityId: string) => boolean,
  moves: Moves = {},
  grouped = true,
): ListRow[] {
  const placed = (id: string, time: number): Placed => ({
    id,
    time,
    key: sortKey(id, time, moves),
    moved: isMoved(id, time, moves),
  });
  const rowOf = (chat: ChatSummary, inside = false): ListRow => ({
    kind: 'chat',
    chat,
    inside,
    ...placed(chat.id, timeOf(chat)),
  });
  const groups = new Map<string, ChatSummary[]>();
  for (const chat of grouped ? chats : []) {
    if (!chat.community || chat.isPinned) continue;
    const list = groups.get(chat.community.id);
    if (list) list.push(chat);
    else groups.set(chat.community.id, [chat]);
  }
  const done = new Set<string>();
  const top: ListRow[] = [];
  for (const chat of chats) {
    const community = chat.isPinned ? undefined : chat.community;
    const list = community && groups.get(community.id);
    if (!community || !list || list.length < 2) {
      top.push(rowOf(chat));
      continue;
    }
    if (done.has(community.id)) continue;
    done.add(community.id);
    top.push({
      kind: 'community',
      community,
      chats: list,
      open: isOpen(community.id),
      ...placed(communityRowId(community.id), Math.max(...list.map(timeOf))),
    });
  }
  return top.sort(byPlace).flatMap((row) =>
    row.kind === 'community' && row.open ? [row, ...row.chats.map((c) => rowOf(c, true)).sort(byPlace)] : [row],
  );
}

const isPinned = (row: ListRow) => row.kind === 'chat' && Boolean(row.chat.isPinned);
const byPlace = (a: ListRow, b: ListRow) => Number(isPinned(b)) - Number(isPinned(a)) || b.key - a.key;

/** The rows it can change places with: the pinned ones, the groups of its community, or all the others. */
export function neighbours(rows: ListRow[], id: string): ListRow[] {
  const me = rows.find((r) => r.id === id);
  if (!me) return [];
  if (me.kind === 'chat' && me.inside) {
    return rows.filter((r) => r.kind === 'chat' && r.inside && r.chat.community?.id === me.chat.community?.id);
  }
  return rows.filter((r) => !(r.kind === 'chat' && r.inside) && isPinned(r) === isPinned(me));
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
