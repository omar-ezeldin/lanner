import { expect, it } from 'vitest';
import { getBidiProps } from '@/lib/bidi';
import { messagePreview } from '@/lib/preview';
import { FIRST_LENGTH, shorten } from '@/lib/shorten';

it('shows the beginning of a long text, whole letters only', () => {
  expect(shorten('short')).toBeNull();
  expect(shorten('a'.repeat(FIRST_LENGTH + 40))).toBeNull();
  const words = 'word '.repeat(400);
  expect(shorten(words)!.length).toBeLessThanOrEqual(FIRST_LENGTH);
  expect(shorten(words)!.endsWith('word')).toBe(true);
  expect(shorten(words, 1)).toBeNull();
  for (const one of ['😀', '👨‍👩‍👧', '👍🏽', '❤️', 'é']) {
    const cut = shorten(one.repeat(2000))!;
    expect(cut.length % one.length, one).toBe(0);
    expect(cut.length).toBeGreaterThan(FIRST_LENGTH - 45);
  }
  expect(shorten('a\n'.repeat(60))!.split('\n')).toHaveLength(24);
});

it('reads a giant message in no time', () => {
  const giant = '😀 '.repeat(20_000) + '*'.repeat(5000) + 'مرحبا';
  const began = performance.now();
  getBidiProps(giant);
  const line = messagePreview({ body: giant } as Parameters<typeof messagePreview>[0]);
  expect(line.length).toBeLessThan(500);
  shorten(giant);
  expect(performance.now() - began).toBeLessThan(100);
});
