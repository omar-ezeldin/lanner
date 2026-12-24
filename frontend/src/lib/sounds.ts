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

export function savedSounds(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

export function keepSounds(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // Then only until it is closed
  }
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
