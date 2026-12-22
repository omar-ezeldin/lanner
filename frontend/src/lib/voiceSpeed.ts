export type VoiceSpeed = 1 | 1.5 | 2;
export const VOICE_SPEEDS: readonly VoiceSpeed[] = [1, 1.5, 2];

/** One speed for all voice messages, and the ones that were given their own. */
export interface VoiceSpeeds {
  all: VoiceSpeed;
  /** By account and message. */
  own: Record<string, VoiceSpeed>;
}

const KEY = 'lanner.voice-speeds';
const MOST = 500;
const isSpeed = (v: unknown): v is VoiceSpeed => VOICE_SPEEDS.includes(v as VoiceSpeed);

export const speedKey = (accountId: string | null, messageId: string) => `${accountId ?? ''}/${messageId}`;

export function savedVoiceSpeeds(): VoiceSpeeds {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<VoiceSpeeds> | null;
    const own = Object.entries(saved?.own ?? {}).filter(([, speed]) => isSpeed(speed));
    return { all: isSpeed(saved?.all) ? saved.all : 1, own: Object.fromEntries(own) };
  } catch {
    return { all: 1, own: {} };
  }
}

export function saveVoiceSpeeds({ all, own }: VoiceSpeeds): void {
  try {
    // The oldest go first
    localStorage.setItem(KEY, JSON.stringify({ all, own: Object.fromEntries(Object.entries(own).slice(-MOST)) }));
  } catch {
    // Private window: it lasts until the page is closed
  }
}
