import { describe, expect, it } from 'vitest';
import { linePath, textDirection } from '@/lib/marks';

describe('marks', () => {
  it('draws a dot for a single press and ends a line where the pen was lifted', () => {
    expect(linePath([5, 6])).toBe('M5 6l0.01 0');
    expect(linePath([0, 0, 10, 0, 20, 10])).toBe('M0 0Q10 0 15 5L20 10');
  });

  it('writes Arabic from the right', () => {
    expect(textDirection('هنا')).toBe('rtl');
    expect(textDirection('here هنا')).toBe('ltr');
  });
});
