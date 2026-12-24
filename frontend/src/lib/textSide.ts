type Box = HTMLTextAreaElement | HTMLInputElement;

/**
 * Ctrl and the left or right Shift put the text of a box on that side. The browser writes the side into the box for that,
 * and it stayed there: Arabic and English no longer found theirs. With the next letter the box follows the text again.
 */
export function freeTextSides(root: Document = document): void {
  const own = new WeakSet<Box>();
  const before = new WeakMap<Box, string>();
  const box = (e: Event): Box | null => (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement ? e.target : null);
  const note = (e: Event) => {
    const el = box(e);
    if (!el) return;
    if (el.getAttribute('dir') === 'auto') own.add(el);
    before.set(el, el.value);
  };
  root.addEventListener('focusin', note, true);
  root.addEventListener('keydown', note, true);
  root.addEventListener(
    'input',
    (e) => {
      const el = box(e);
      // The keys for the side come as input too, with nothing written
      if (el && own.has(el) && before.get(el) !== el.value) el.setAttribute('dir', 'auto');
    },
    true,
  );
}
