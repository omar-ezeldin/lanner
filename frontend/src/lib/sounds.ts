/** Short sounds for what happens in the chat. They lie in public/sounds; the one of notifications is in the desktop program. */
export type Sound = 'sent' | 'here' | 'failed';

const KEY = 'lanner.sounds';
/** Several at once (a message to five chats) are heard as one. */
const GAP_MS = 120;
const files = new Map<Sound, HTMLAudioElement>();
const last = new Map<Sound, number>();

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

export function playSound(name: Sound): void {
  if (typeof Audio === 'undefined') return;
  const now = performance.now();
  if (now - (last.get(name) ?? -GAP_MS) < GAP_MS) return;
  last.set(name, now);
  let sound = files.get(name);
  if (!sound) files.set(name, (sound = new Audio(`/sounds/${name}.wav`)));
  sound.currentTime = 0;
  // Before the first press in the window the browser says no
  sound.play()?.catch(() => {});
}
