import { describe, expect, it } from 'vitest';
import { groupReactions, shortNames, shownReactions } from '@/lib/reactions';

const from = (emoji: string, n: number, fromMe = false) =>
  Array.from({ length: n }, (_, i) => ({ emoji, senderId: `${emoji}${i}`, senderName: `P${i}`, fromMe, updatedAt: '' }));

describe('reactions', () => {
  it('shows the most used and yours, in the order they came', () => {
    const groups = groupReactions([...from('a', 1), ...from('b', 9), ...from('c', 2), ...from('d', 5), ...from('e', 1, true)]);
    expect(shownReactions(groups, 3).map((g) => g.emoji)).toEqual(['b', 'd', 'e']);
    expect(shownReactions(groups, 5)).toBe(groups);
  });

  it('shortens a long list of names', () => {
    expect(shortNames(['A', 'B', 'C', 'D'])).toBe('A, B, C, D');
    expect(shortNames(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 others');
  });
});
