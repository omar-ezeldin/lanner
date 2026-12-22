/**
 * Bluetooth headphones play a moment late, and Windows doesn't say by how much. So what moves with sound waits for it:
 * the bar of a voice message, and the picture of a video. Kept for each device by its name.
 */
const KEY = 'lanner.sound-delay';
/** Usual for Bluetooth, until somebody sets their own. */
export const BLUETOOTH_MS = 180;
export const MOST_DELAY_MS = 500;

export type SoundDelays = Record<string, number>;

export function savedSoundDelays(): SoundDelays {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as SoundDelays | null;
    return Object.fromEntries(Object.entries(saved ?? {}).filter(([, ms]) => ms >= 0 && ms <= MOST_DELAY_MS));
  } catch {
    return {};
  }
}

export function saveSoundDelays(delays: SoundDelays): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(delays));
  } catch {
    // Private window: it lasts until the page is closed
  }
}
