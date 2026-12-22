import { describe, expect, it } from 'vitest';
import { summarize, whyNoMicrophone } from '@/lib/recorder';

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
    expect(whyNoMicrophone(new Error('x'))).toMatch(/didn’t start/);
  });
});
