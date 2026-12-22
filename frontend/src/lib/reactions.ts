import type { Reaction } from '@/transport';

export interface ReactionGroup {
  emoji: string;
  count: number;
  fromMe: boolean;
  names: string[];
}

/** One for each emoji, in the order they came. */
export function groupReactions(reactions: Reaction[]): ReactionGroup[] {
  const map = new Map<string, ReactionGroup>();
  for (const r of reactions) {
    const one = map.get(r.emoji) ?? { emoji: r.emoji, count: 0, fromMe: false, names: [] };
    one.count += 1;
    one.fromMe ||= r.fromMe;
    one.names.push(r.fromMe ? 'You' : (r.senderName ?? 'Someone'));
    map.set(r.emoji, one);
  }
  return [...map.values()];
}

/** The ones a message has room for: the most used, and yours. They keep their places. */
export function shownReactions(groups: ReactionGroup[], room: number): ReactionGroup[] {
  if (groups.length <= room) return groups;
  const best = [...groups].sort((a, b) => Number(b.fromMe) - Number(a.fromMe) || b.count - a.count).slice(0, room);
  return groups.filter((g) => best.includes(g));
}

/** "Sara, Ziad, Nour and 37 others" */
export function shortNames(names: string[]): string {
  if (names.length <= 4) return names.join(', ');
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} others`;
}
