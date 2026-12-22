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

/** A message takes the focus only by key, so a click on one leaves it where it was. */
function focusMessage(el: HTMLElement | undefined) {
  if (!el) return;
  el.tabIndex = -1;
  el.onblur = (e) => {
    // Its menu gives the focus back
    if (!(e.relatedTarget as Element | null)?.closest('[role="menu"]')) el.removeAttribute('tabindex');
  };
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest' });
}

const allMessages = () => [...document.querySelectorAll<HTMLElement>('article[data-message-id]')];

/** The way to a message without a mouse; from there the arrows go on. */
export function focusLastMessage() {
  focusMessage(allMessages().at(-1));
}

export function focusNextMessage(from: HTMLElement, step: 1 | -1) {
  const all = allMessages();
  focusMessage(all[all.indexOf(from) + step]);
}
