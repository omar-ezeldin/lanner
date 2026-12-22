const ITEM = /^(\s*)(?:([-*•>])|(\d{1,3})\.) (.*)$/;

export interface ListStep {
  /** This part of the text is replaced by `text`, and the cursor goes to `cursor`. */
  from: number;
  to: number;
  text: string;
  cursor: number;
}

/** What Shift+Enter does in a list: the next line gets the same mark. On an item with nothing in it the list ends. */
export function nextItem(text: string, start: number, end = start): ListStep | null {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const stop = text.indexOf('\n', end);
  const lineEnd = stop < 0 ? text.length : stop;
  const m = ITEM.exec(text.slice(from, lineEnd));
  if (!m) return null;
  const mark = m[2] ?? `${m[3]}.`;
  const words = from + m[1]!.length + mark.length + 1;
  if (start < words) return null;
  if (!m[4]!.trim() && start === end) return { from, to: lineEnd, text: '', cursor: from };
  if (m[2]) {
    const put = `\n${m[1]}${mark} `;
    return { from: start, to: end, text: put, cursor: start + put.length };
  }
  const put = `\n${m[1]}${Number(m[3]) + 1}. `;
  // The numbers after it count on
  let to = lineEnd;
  let after = text.slice(end, lineEnd);
  for (let n = Number(m[3]) + 1; text[to] === '\n'; n += 1) {
    const next = text.indexOf('\n', to + 1);
    const line = text.slice(to + 1, next < 0 ? text.length : next);
    const item = ITEM.exec(line);
    if (!item || item[1] !== m[1] || Number(item[3]) !== n) break;
    after += `\n${m[1]}${n + 1}. ${item[4]}`;
    to += 1 + line.length;
  }
  return { from: start, to: to === lineEnd ? end : to, text: put + (to === lineEnd ? '' : after), cursor: start + put.length };
}

/** A last item with nothing in it was only begun: it isn't sent. */
export const withoutEmptyItem = (text: string) => text.replace(/\n[ \t]*(?:[-*•>]|\d{1,3}\.) ?\s*$/, '');
