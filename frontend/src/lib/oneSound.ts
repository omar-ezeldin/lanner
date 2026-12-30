/** Only one thing in the chat is heard at a time: a sticker, a round video. This stops the one that is. */
let stop: (() => void) | null = null;

/** Whoever begins gives the way to stop it; what was heard until now ends. */
export function hearOnly(mine: () => void): void {
  if (stop !== mine) stop?.();
  stop = mine;
}
export function heardOut(mine: () => void): void {
  if (stop === mine) stop = null;
}
/** A recording, a call or a voice message begins. */
export const quietNow = (): void => stop?.();
