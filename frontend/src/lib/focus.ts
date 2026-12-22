/**
 * The message box is where typing belongs. Everything that closes or finishes
 * gives the cursor back to it through here.
 */
let box: HTMLTextAreaElement | null = null;

export function setMessageBox(el: HTMLTextAreaElement | null): void {
  box = el;
}

export function focusMessageBox(): void {
  // On a phone this would throw the keyboard up over half of the screen
  if (window.matchMedia?.('(pointer: coarse)')?.matches) return;
  box?.focus({ preventScroll: true });
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable
  );
}
