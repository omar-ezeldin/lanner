import { afterEach, describe, expect, it, vi } from 'vitest';
import { listRows, neighbours } from '@/lib/communities';
import { moveTo, savedMoves, saveMoves, sortKey, toBottom, type Moves } from '@/lib/moved';
import type { ChatSummary } from '@/transport';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 12, minute)).toISOString();
const chat = (id: string, minute: number, more: Partial<ChatSummary> = {}) =>
  ({ id, title: id, unreadCount: 0, lastActivityAt: at(minute), ...more }) as ChatSummary;
const ids = (chats: ChatSummary[], moves: Moves = {}, open = false) => listRows(chats, () => open, moves).map((r) => r.id);
/** Lets go of `id` at place `to` and says how the list looks then. */
const drop = (chats: ChatSummary[], id: string, to: number, moves: Moves = {}, open = false) => {
  const { [id]: _, ...rest } = moves;
  const move = moveTo(id, to, neighbours(listRows(chats, () => open, moves), id));
  return move ? { ...rest, [id]: move } : rest;
};

const chats = [chat('a', 50), chat('b', 40), chat('c', 30), chat('d', 20)];

describe('chats moved by hand', () => {
  it('goes where it is put', () => {
    expect(ids(chats, drop(chats, 'a', 2))).toEqual(['b', 'c', 'a', 'd']);
    expect(ids(chats, drop(chats, 'a', 3))).toEqual(['b', 'c', 'd', 'a']);
    expect(ids(chats, drop(chats, 'd', 0))).toEqual(['d', 'a', 'b', 'c']);
  });

  it('stays down when a message comes, and only the others rise', () => {
    const moves = drop(chats, 'a', 2);
    expect(ids([chat('a', 59), ...chats.slice(1)], moves)).toEqual(['b', 'c', 'a', 'd']);
    expect(ids([...chats.slice(0, 3), chat('d', 59)], moves)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('can be told to rise with the next message instead', () => {
    const { a } = drop(chats, 'a', 2);
    const old = Date.parse(at(50));
    expect(sortKey('a', old, { a: a! }, false)).toBe(a!.key);
    expect(sortKey('a', old + 1, { a: a! }, false)).toBe(old + 1);
  });

  it('put back where it belongs, it is a normal chat again', () => {
    const moves = drop(chats, 'a', 2);
    expect(drop(chats, 'a', 0, moves)).toEqual({});
  });

  it('the bottom is under everything, also under what is there already', () => {
    const one: Moves = { a: toBottom(Date.parse(at(50)), {}) };
    const two = { ...one, b: toBottom(Date.parse(at(40)), one) };
    expect(ids([...chats, chat('old', -500_000)], two)).toEqual(['c', 'd', 'old', 'a', 'b']);
  });

  it('pinned chats stay above and change places among themselves', () => {
    const some = [chat('p', 5, { isPinned: true }), chat('q', 1, { isPinned: true }), ...chats];
    expect(neighbours(listRows(some, () => false), 'a').map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(some, drop(some, 'p', 1))).toEqual(['q', 'p', 'a', 'b', 'c', 'd']);
  });

  it('a community moves as one, and its groups inside it', () => {
    const community = { id: 'club', title: 'Club' };
    const some = [chat('x', 55, { community }), chat('y', 45, { community }), ...chats];
    expect(ids(some, drop(some, 'community:club', 2))).toEqual(['a', 'b', 'community:club', 'c', 'd']);
    const inside = drop(some, 'x', 1, {}, true);
    const rows = listRows(some, () => true, inside);
    expect(rows.map((r) => r.id)).toEqual(['community:club', 'y', 'x', 'a', 'b', 'c', 'd']);
    // Folded it still speaks with its newest message
    expect(rows[0]!.kind === 'community' && rows[0].chats[0]!.id).toBe('x');
  });
});

describe('kept', () => {
  afterEach(() => void vi.unstubAllGlobals());
  it('by account, and what is broken is left out', () => {
    let kept: string | null = null;
    vi.stubGlobal('localStorage', { getItem: () => kept, setItem: (_: string, v: string) => (kept = v) });
    expect(savedMoves()).toEqual({});
    saveMoves({ me: { a: { key: 1, since: 2 } } });
    expect(savedMoves()).toEqual({ me: { a: { key: 1, since: 2 } } });
    kept = '{"me":{"a":{"key":"x"},"b":null},"you":null}';
    expect(savedMoves()).toEqual({ me: {}, you: {} });
    kept = 'nonsense';
    expect(savedMoves()).toEqual({});
  });
});
