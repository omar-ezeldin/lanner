import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { beginsTurn, keepSounds, savedSounds } from './sounds';

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
});
afterAll(() => vi.unstubAllGlobals());

it('hears only the first of several in a row from one side', () => {
  const now = Date.now();
  const one = (fromMe: boolean, minutes: number, kind = 'text') => ({ fromMe, kind, createdAt: new Date(now - minutes * 60_000).toISOString() });
  expect(beginsTurn(undefined, true, now)).toBe(true);
  expect(beginsTurn(one(true, 1), true, now)).toBe(false);
  expect(beginsTurn(one(false, 1), true, now)).toBe(true);
  expect(beginsTurn(one(false, 1), false, now)).toBe(false);
  expect(beginsTurn(one(false, 6), false, now)).toBe(true);
  expect(beginsTurn(one(false, 1, 'system'), false, now)).toBe(true);
});

it('keeps each switch, and what the one switch before said', () => {
  expect(savedSounds()).toEqual({ sent: true, here: true, failed: true });
  localStorage.setItem('lanner.sounds', '0');
  expect(savedSounds()).toEqual({ sent: false, here: false, failed: false });
  keepSounds({ sent: true, here: false, failed: true });
  expect(savedSounds()).toEqual({ sent: true, here: false, failed: true });
});
