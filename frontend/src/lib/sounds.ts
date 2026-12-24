/** Short sounds for what happens in the chat. They lie in public/sounds; the one of notifications is in the desktop program. */
export type Sound = 'sent' | 'here' | 'failed';

const KEY = 'lanner.sounds';
/** Several at once (a message to five chats) are heard as one. */
const GAP_MS = 120;
/** Later than this it no longer belongs to what is seen. */
const TOO_LATE_MS = 200;
/** An open way to the speakers costs battery. */
const REST_MS = 20_000;
const last = new Map<Sound, number>();
let context: AudioContext | undefined;
let files: Record<Sound, Promise<AudioBuffer | null>> | undefined;
let rest: ReturnType<typeof setTimeout> | undefined;

/** Which of them are heard. */
export type SoundChoice = Record<Sound, boolean>;
const all = (on: boolean): SoundChoice => ({ sent: on, here: on, failed: on });

export function savedSounds(): SoundChoice {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '1');
    // Until Canary 34 it was one switch: 0 or 1
    return typeof saved === 'object' ? { ...all(true), ...saved } : all(saved !== 0);
  } catch {
    return all(true);
  }
}

export function keepSounds(choice: SoundChoice): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(choice));
  } catch {
    // Then only until it is closed
  }
}

/** After this long, one more from the same side is news again. */
const TURN_MS = 5 * 60_000;

/** Several in a row from one side are one turn, and only its first is heard. In a group the others are one side. */
export function beginsTurn(before: { fromMe: boolean; kind: string; createdAt: string } | undefined, fromMe: boolean, now = Date.now()): boolean {
  return !before || before.kind === 'system' || before.fromMe !== fromMe || now - Date.parse(before.createdAt) > TURN_MS;
}

/**
 * Opens the way to the speakers while somebody still writes, so that the sound starts with the bubble and not after it.
 * Before the first press in the window the browser allows none.
 */
export function readySounds(): AudioContext | null {
  if (typeof AudioContext === 'undefined' || navigator.userActivation?.hasBeenActive === false) return null;
  const ctx = (context ??= new AudioContext({ latencyHint: 'interactive' }));
  const load = (name: Sound) =>
    fetch(`/sounds/${name}.wav`)
      .then((file) => file.arrayBuffer())
      .then((bytes) => ctx.decodeAudioData(bytes))
      .catch(() => null);
  files ??= { sent: load('sent'), here: load('here'), failed: load('failed') };
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  clearTimeout(rest);
  rest = setTimeout(() => void ctx.suspend().catch(() => {}), REST_MS);
  return ctx;
}

export function playSound(name: Sound): void {
  const now = performance.now();
  if (now - (last.get(name) ?? -GAP_MS) < GAP_MS) return;
  const ctx = readySounds();
  if (!ctx || !files) return;
  last.set(name, now);
  void Promise.all([files[name], ctx.state === 'running' ? null : ctx.resume()]).then(([buffer]) => {
    if (!buffer || performance.now() - now > TOO_LATE_MS) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
  }, () => {});
}
