/** Pictures that were asked for already: whether there is one. */
export const asked = new Map<string, boolean>();

let round = 0;
const listeners = new Set<() => void>();

export const pictureRound = () => round;
export function onPictureRound(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Connected now: what was missing until here may only have been asked for too early. */
export function askAgain(): void {
  let missing = false;
  for (const [url, there] of asked) {
    if (there) continue;
    asked.delete(url);
    missing = true;
  }
  if (!missing) return;
  round += 1;
  listeners.forEach((l) => l());
}
