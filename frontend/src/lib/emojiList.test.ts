import { expect, it } from 'vitest';
import emoji from '@/data/emoji.json';
import { inSkin } from '@/lib/emojiList';

it('has every group and the newer ones', () => {
  const list = emoji as unknown as Array<[string, string, string, number, number, number?]>;
  expect(new Set(list.map((e) => e[3])).size).toBe(9);
  for (const one of ['🙂‍↔️', '🙂‍↕️', '🐦‍🔥', '🍋‍🟩', '⛓️‍💥', '🍄‍🟫', '🫩', '🫆', '0️⃣', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '🇪🇬']) expect(list.some((e) => e[0] === one), one).toBe(true);
  expect(list.filter((e) => e[5]).length).toBe(44);
});

it('colours the skin and nothing else', () => {
  expect(inSkin('👋', 0)).toBe('👋');
  expect(inSkin('👋', 5)).toBe('👋🏿');
  expect(inSkin('✌️', 1)).toBe('✌🏻');
  expect(inSkin('🏃‍♀️', 3)).toBe('🏃🏽‍♀️');
});
