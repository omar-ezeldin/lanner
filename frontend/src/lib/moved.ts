/**
 * Rows of the chat list that were moved by hand. A moved row is sorted as if its
 * newest message came at `key`, so it keeps its neighbours, works under every
 * filter and needs no numbering when other chats come and go.
 */
export interface Move {
  key: number;
  /** Its newest message at the moment it was moved. */
  since: number;
}
export type Moves = Record<string, Move>;

/** False: a chat goes back to its normal place with the next message. */
export const STAYS_WHEN_A_MESSAGE_COMES = true;

export const isMoved = (id: string, time: number, moves: Moves, stays = STAYS_WHEN_A_MESSAGE_COMES) => {
  const move = moves[id];
  return move !== undefined && (stays || time <= move.since);
};

/** What a row is sorted by. `time` is that of its newest message. */
export const sortKey = (id: string, time: number, moves: Moves, stays = STAYS_WHEN_A_MESSAGE_COMES) =>
  isMoved(id, time, moves, stays) ? moves[id]!.key : time;

/** Under everything that is there, and under what was put there before. */
export const toBottom = (time: number, moves: Moves): Move => ({
  key: Math.min(0, ...Object.values(moves).map((m) => m.key)) - 1,
  since: time,
});

interface Place {
  id: string;
  key: number;
  time: number;
}

/**
 * The move that puts `id` before the row that is number `to` among the others.
 * Null: that is where it belongs anyway, so it is a normal chat again.
 */
export function moveTo(id: string, to: number, rows: Place[]): Move | null {
  const me = rows.find((r) => r.id === id);
  if (!me) return null;
  const others = rows.filter((r) => r.id !== id);
  const above = others[to - 1]?.key ?? Infinity;
  const below = others[to]?.key ?? -Infinity;
  if (above >= me.time && me.time >= below) return null;
  const key =
    above === Infinity ? below + 1000 : below === -Infinity ? above - 1000 : (above + below) / 2;
  return { key, since: me.time };
}

const KEY = 'lanner.moved-chats';

/** By account, so one account's list never changes the other's. */
export function savedMoves(): Record<string, Moves> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(
      Object.entries(saved).map(([account, moves]) => [
        account,
        Object.fromEntries(
          Object.entries((moves ?? {}) as Moves).filter(
            ([, m]) => Number.isFinite(m?.key) && Number.isFinite(m?.since),
          ),
        ),
      ]),
    );
  } catch {
    return {};
  }
}

export function saveMoves(all: Record<string, Moves>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Private window: it lasts until the page is closed
  }
}
