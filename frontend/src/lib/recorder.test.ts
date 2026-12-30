import { describe, expect, it } from 'vitest';
import { lastWordEnds, summarize, whyNoMicrophone } from '@/lib/recorder';

describe('recorder', () => {
  it('keeps the loud moments of a long recording', () => {
    const levels = Array.from({ length: 480 }, (_, i) => (i === 100 ? 0.9 : 0.2));
    const bars = summarize(levels);
    expect(bars).toHaveLength(48);
    expect(bars[10]).toBe(0.9);
    expect(bars.filter((b) => b === 0.2)).toHaveLength(47);
  });

  it('fills the bars from a short one, and is flat for silence', () => {
    expect(summarize([0.5, 0.8], 4)).toEqual([0.5, 0.5, 0.8, 0.8]);
    expect(summarize([], 3)).toEqual([0.1, 0.1, 0.1]);
  });

  it('says why there is no microphone', () => {
    expect(whyNoMicrophone(new DOMException('', 'NotAllowedError'))).toMatch(/isn’t allowed/);
    expect(whyNoMicrophone(new DOMException('', 'InvalidStateError'))).toMatch(/is finished/);
    expect(whyNoMicrophone(new Error('x'))).toMatch(/didn’t start/);
  });

  /** When it ends for a voice that is as loud as `level` says, asked every 20 ms. */
  const end = (loudest: number, level: (at: number) => number) => {
    const over = lastWordEnds(loudest);
    let at = 0;
    while (!over(at, level(at))) at += 20;
    return at;
  };

  it('ends soon after the last word', () => {
    expect(end(0.8, () => 0)).toBe(280);
    expect(end(0.8, (at) => (at < 400 ? 0.8 : 0.1))).toBe(560);
  });

  it('is not fooled by the key, a stop inside a word or a fan', () => {
    expect(end(0.8, (at) => (at < 100 ? 1 : 0))).toBe(280);
    expect(end(0.8, (at) => (at < 200 || (at >= 300 && at < 500) ? 0.7 : 0.1))).toBe(660);
    expect(end(0.8, () => 0.38)).toBe(280);
  });

  it('ends when it never gets quiet', () => {
    expect(end(0.8, () => 0.8)).toBe(1200);
  });
});
