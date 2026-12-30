import type { MessageRecord, VoiceNote } from '@/transport';

const KINDS: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', weba: 'audio/webm',
};
// WMA, MIDI and the like stay files: no window plays them
const PLAYED = new Set([...Object.values(KINDS), 'audio/mp3', 'audio/x-m4a', 'audio/m4a', 'audio/x-wav', 'audio/wave', 'audio/x-flac', 'audio/opus']);

/** What kind of sound a file is, by its type or else by its name; null when it isn't one. */
export function audioType(mimeType: string | undefined, name: string | undefined): string | null {
  const type = (mimeType ?? '').split(';')[0]!.trim().toLowerCase();
  const byName = KINDS[/\.([a-z0-9]+)$/i.exec(name ?? '')?.[1]?.toLowerCase() ?? ''];
  if (byName && (!type || type.startsWith('audio/') || type === 'application/octet-stream' || type === 'application/ogg')) return byName;
  return PLAYED.has(type) ? type : null;
}

/** What can be played in a message: a voice message, or a sound that came as a file. */
export function soundIn(message: MessageRecord): VoiceNote | undefined {
  const { media, voiceNote, viewOnce, deleted } = message;
  if (voiceNote || !media?.fullUrl || viewOnce || deleted) return voiceNote;
  const mimeType = media.kind === 'audio' || media.kind === 'document' ? audioType(media.mimeType, media.fileName) : null;
  // Nobody is told that a file was played
  return mimeType ? { mediaId: media.mediaId, url: media.fullUrl, mimeType, durationMs: media.durationMs ?? 0, waveform: [], listened: true } : undefined;
}

/** How long a sound lasts, 0 when this can't be read here. */
export const audioLength = (url: string) =>
  new Promise<number>((resolve) => {
    const sound = new Audio();
    const done = (ms: number) => {
      window.clearTimeout(late);
      sound.removeAttribute('src');
      resolve(ms);
    };
    const late = window.setTimeout(() => done(0), 3000);
    sound.preload = 'metadata';
    sound.onloadedmetadata = () => done(Number.isFinite(sound.duration) ? Math.round(sound.duration * 1000) : 0);
    sound.onerror = () => done(0);
    sound.src = url;
  });
