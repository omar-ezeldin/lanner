import { expect, it } from 'vitest';
import { nextItem, withoutEmptyItem } from '@/lib/lists';

/** `|` is the cursor. */
const press = (text: string) => {
  const at = text.indexOf('|');
  const plain = text.replace('|', '');
  const s = nextItem(plain, at);
  if (!s) return null;
  const out = plain.slice(0, s.from) + s.text + plain.slice(s.to);
  return `${out.slice(0, s.cursor)}|${out.slice(s.cursor)}`;
};

it('goes on with the same mark', () => {
  expect(press('- milk|')).toBe('- milk\n- |');
  expect(press('to buy\n* milk|')).toBe('to buy\n* milk\n* |');
  expect(press('> said|')).toBe('> said\n> |');
  expect(press('1. one|')).toBe('1. one\n2. |');
  expect(press('9. nine|')).toBe('9. nine\n10. |');
  expect(press('- لبن|')).toBe('- لبن\n- |');
});

it('splits an item, and the numbers after it count on', () => {
  expect(press('- bread and |milk')).toBe('- bread and \n- |milk');
  expect(press('1. a|\n2. b\n3. c\nend')).toBe('1. a\n2. |\n3. b\n4. c\nend');
  expect(press('1. a|b\n2. c')).toBe('1. a\n2. |b\n3. c');
  expect(press('1. a|\n5. b')).toBe('1. a\n2. |\n5. b');
});

it('ends on an empty item, and leaves everything else alone', () => {
  expect(press('- milk\n- |')).toBe('- milk\n|');
  expect(press('1. a\n2. |\nend')).toBe('1. a\n|\nend');
  for (const none of ['hello|', '-milk|', '|- milk', '3.5 kg|', '- milk\n|', 'a - b|']) expect(press(none)).toBeNull();
});

it('does not send an item that was only begun', () => {
  expect(withoutEmptyItem('- a\n- ')).toBe('- a');
  expect(withoutEmptyItem('1. a\n2.')).toBe('1. a');
  for (const same of ['- ', '- a', '- a\n- b', 'a - ', '5.']) expect(withoutEmptyItem(same)).toBe(same);
});
