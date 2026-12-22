/** How much of a text is shown at first, and how much more each time. */
export const FIRST_LENGTH = 700;
export const MORE_LENGTH = 3000;
const FIRST_LINES = 24;
const MORE_LINES = 100;
/** Holds on to what is before it: half an emoji is none. */
const JOINED = /^[\u200d\ufe0e\ufe0f\u20e3\p{M}\p{Emoji_Modifier}\udc00-\udfff]/u;

/**
 * The beginning of a text, or null when all of it fits. A message can have 65,000
 * characters and anybody can send one, so this comes before everything that reads
 * the text: direction, marks, links, names, layout.
 */
export function shorten(text: string, more = 0): string | null {
  const most = FIRST_LENGTH + more * MORE_LENGTH;
  const lines = FIRST_LINES + more * MORE_LINES;
  // A little too long isn't worth a button
  const part = text.length > most * 1.1 ? text.slice(0, most) : text;
  let end = part.length;
  for (let i = -1, n = 0; n <= lines; n++) {
    i = part.indexOf('\n', i + 1);
    if (i < 0) break;
    if (n === lines - 1) return text.slice(0, i).trimEnd();
  }
  if (end === text.length) return null;
  const space = part.slice(0, end).search(/\s\S{0,30}$/);
  if (space > 0) return part.slice(0, space).trimEnd();
  while (end > 0 && end > most - 40 && (JOINED.test(text.slice(end, end + 2)) || /[\udc00-\udfff]/.test(text[end]!) || text[end - 1] === '\u200d')) end--;
  return part.slice(0, end);
}
