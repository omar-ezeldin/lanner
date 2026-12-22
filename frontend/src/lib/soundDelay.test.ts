import { beforeEach, expect, it, vi } from 'vitest';
import { soundDelayOf } from '@/store/useLannerStore';
import { BLUETOOTH_MS, savedSoundDelays, saveSoundDelays } from './soundDelay';

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
});

it('guesses for Bluetooth only, until somebody sets their own', () => {
  const buds = { name: 'Buds', bluetooth: true };
  expect(soundDelayOf({ speaker: buds, soundDelays: {} })).toBe(BLUETOOTH_MS);
  expect(soundDelayOf({ speaker: buds, soundDelays: { Buds: 0 } })).toBe(0);
  expect(soundDelayOf({ speaker: { name: 'Speakers', bluetooth: false }, soundDelays: { Buds: 240 } })).toBe(0);
});

it('keeps what makes sense', () => {
  saveSoundDelays({ Buds: 240, Broken: -5, Far: 9000 });
  expect(savedSoundDelays()).toEqual({ Buds: 240 });
  localStorage.setItem('lanner.sound-delay', 'no');
  expect(savedSoundDelays()).toEqual({});
});
