import { describe, expect, it } from 'vitest';
import { giveColours, nameColour } from './nameColours';

const people = (n: number) => Array.from({ length: n }, (_, i) => `person-${i}@test`);

describe('name colours', () => {
  it('gives ten people ten colours', () => {
    expect(new Set(giveColours('a', people(10)).values()).size).toBe(10);
  });
  it('repeats evenly when there are more people than colours', () => {
    const uses = new Map<number, number>();
    for (const at of giveColours('b', people(20)).values()) uses.set(at, (uses.get(at) ?? 0) + 1);
    expect([...uses.values()]).toEqual(new Array(10).fill(2));
  });
  it('keeps a colour when others come in later', () => {
    const before = new Map(giveColours('c', people(4)));
    giveColours('c', people(12));
    for (const [id, at] of before) expect(giveColours('c', []).get(id)).toBe(at);
  });
  it('does not depend on the order they are named in', () => {
    const [a, b] = [giveColours('d', people(7)), giveColours('e', people(7).reverse())];
    for (const id of people(7)) expect(a.get(id)).toBe(b.get(id));
    expect(nameColour('d', 'person-1@test', true)).toBe(nameColour('e', 'person-1@test', true));
  });
});
