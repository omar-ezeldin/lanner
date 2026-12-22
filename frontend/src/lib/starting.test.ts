import { beforeEach, expect, it, vi } from 'vitest';
import { keepStart, lastStart, leftOf, spanOf, START_STEPS } from '@/lib/starting';

const LAST = { app: 2000, connect: 500, accounts: 500, chats: 1000 };
beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
});

it('is wide where the time goes, and never runs into the next step', () => {
  expect(spanOf('app', LAST)).toMatchObject({ from: 0, ms: 2000 });
  expect(spanOf('chats', LAST).from).toBe(0.75);
  for (const last of [LAST, null, { app: 0, connect: 0, accounts: 0, chats: 0 }])
    START_STEPS.forEach((s, i) => {
      const { from, to } = spanOf(s, last);
      expect(to).toBeGreaterThan(from);
      expect(to).toBeLessThan(START_STEPS[i + 1] ? spanOf(START_STEPS[i + 1]!, last).from : 1);
    });
});

it('says what is left only when it can know', () => {
  expect(leftOf('app', 500, LAST)).toBe(3500);
  expect(leftOf('chats', 900, LAST)).toBe(100);
  expect(leftOf('app', 9000, LAST)).toBeNull();
  expect(leftOf('app', 0, null)).toBeNull();
});

it('remembers the last start, and nothing broken', () => {
  expect(lastStart()).toBeNull();
  keepStart(LAST);
  expect(lastStart()).toEqual(LAST);
  localStorage.setItem('lanner-start-ms', '{"app":1}');
  expect(lastStart()).toBeNull();
});
