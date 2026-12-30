/**
 * WhatsApp's own marks: *bold*, _italic_, ~struck~, `code`, ```code``` and, at the
 * start of a line, "> " for a quote and "* ", "- " or "1. " for a list.
 */
export type Inline =
  | { kind: 'text' | 'code' | 'link' | 'size'; text: string }
  | { kind: 'mention'; at: number }
  | { kind: 'bold' | 'italic' | 'struck'; inside: Inline[] };

export type Block =
  | { kind: 'plain' | 'quote' | 'bullet'; inside: Inline[] }
  | { kind: 'number'; number: string; inside: Inline[] };

/** A mention stands in the text as one of these, so that marks can go around it. */
const PLACE = 0xe000;
export const mentionPlace = (at: number) => String.fromCharCode(PLACE + at);

const NAMES = { '*': 'bold', _: 'italic', '~': 'struck' } as const;
// A mark counts only at the edge of a word: 2*3*4 and snake_case_name stay as they are
const EMPHASIS = '(?<![\\p{L}\\p{N}])([*_~])(?!\\s|\\1)((?:(?!\\1)[^\\n])+)(?<!\\s)\\1(?![\\p{L}\\p{N}])';
const INLINE = new RegExp(
  `\`\`\`([^]+?)\`\`\`|\`([^\`\\n]+)\`|(https?:\\/\\/[^\\s<>)"']+)|(\\b\\d+(?:\\.\\d+)?[×x](?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}+]|\\d[ -])(?:\\+|0)\\d(?:[ -]?\\d){7,14}(?![\\p{L}\\p{N}]))|([\\ue000-\\uefff])|${EMPHASIS.replaceAll('\\1', '\\6')}`,
  'gu',
);

/** What ends the sentence around an address isn't part of it. */
const AFTER_LINK = /(?<![.,;:!?…*_~،؛؟۔»”])[.,;:!?…*_~،؛؟۔»”]+$/;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let from = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > from) out.push({ kind: 'text', text: text.slice(from, m.index) });
    from = m.index + m[0].length;
    const code = m[1] ?? m[2];
    if (code !== undefined) out.push({ kind: 'code', text: code.replace(/^\n|\n$/g, '') });
    else if (m[3]) {
      const address = m[3].replace(AFTER_LINK, '');
      out.push({ kind: 'link', text: address });
      from = m.index + address.length;
    }
    else if (m[4]) out.push({ kind: 'size', text: m[4] });
    else if (m[5]) out.push({ kind: 'mention', at: m[5].charCodeAt(0) - PLACE });
    else out.push({ kind: NAMES[m[6] as keyof typeof NAMES], inside: parseInline(m[7]!) });
  }
  if (from < text.length) out.push({ kind: 'text', text: text.slice(from) });
  return out;
}

/** The first address in a text, as it stands there: it gets the preview. */
export function firstLink(text: string): string | null {
  if (!text.includes('://')) return null;
  const find = (list: Inline[]): string | null => {
    for (const part of list) {
      const found = part.kind === 'link' ? part.text : 'inside' in part ? find(part.inside) : null;
      if (found) return found;
    }
    return null;
  };
  return find(parseInline(text))?? null;
}

export function parseBlocks(text: string): Block[] {
  const out: Block[] = [];
  let plain: string[] = [];
  const flush = () => {
    if (plain.length) out.push({ kind: 'plain', inside: parseInline(plain.join('\n')) });
    plain = [];
  };
  // The lines of a code block belong together
  for (const line of text.match(/(?:```[^]+?```|[^\n])+|(?<=\n|^)(?=\n|$)/g) ?? []) {
    const m = /^(?:(>)|([*\-•])|(\d{1,3})\.) (?=\S)/.exec(line);
    if (!m) {
      plain.push(line);
      continue;
    }
    flush();
    const inside = parseInline(line.slice(m[0].length));
    if (m[3]) out.push({ kind: 'number', number: m[3], inside });
    else out.push({ kind: m[1] ? 'quote' : 'bullet', inside });
  }
  flush();
  return out;
}

export type Look = 'mark' | 'bold' | 'italic' | 'struck' | 'code' | 'quote' | 'link';
export interface Piece {
  text: string;
  looks: readonly Look[];
}

/**
 * The text as it stands, cut where it looks different, for showing the marks while they are
 * written. The pieces put together are always the text itself.
 */
export function markPieces(text: string): Piece[] {
  const out: Piece[] = [];
  const add = (piece: string, looks: readonly Look[]) => {
    if (piece) out.push({ text: piece, looks });
  };
  const inline = (part: string, looks: readonly Look[]) => {
    let from = 0;
    for (const m of part.matchAll(INLINE)) {
      const mark = m[1] !== undefined ? '```' : m[2] !== undefined ? '`' : m[6];
      const look = m[3] ? 'link' : m[6] ? NAMES[m[6] as keyof typeof NAMES] : mark ? 'code' : null;
      if (!look) continue;
      add(part.slice(from, m.index), looks);
      from = m.index + m[0].length;
      if (!mark) {
        add(m[0], [...looks, look]);
        continue;
      }
      add(mark, [...looks, 'mark']);
      const inside = m[0].slice(mark.length, -mark.length);
      if (look === 'code') add(inside, [...looks, look]);
      else inline(inside, [...looks, look]);
      add(mark, [...looks, 'mark']);
    }
    add(part.slice(from), looks);
  };
  let from = 0;
  // Lines, with the ones of a code block together, as parseBlocks reads them
  for (const line of text.matchAll(/(?:```[^]+?```|[^\n])+/g)) {
    add(text.slice(from, line.index), []);
    from = line.index + line[0].length;
    const start = /^(?:(>)|[*\-•]|\d{1,3}\.) (?=\S)/.exec(line[0]);
    if (start) add(start[0], ['mark']);
    inline(line[0].slice(start?.[0].length ?? 0), start?.[1] ? ['quote'] : []);
  }
  add(text.slice(from), []);
  return out;
}

/** The same text without its marks, for one line in the chat list. */
export function withoutMarks(text: string): string {
  if (!/[*_~`>]/.test(text)) return text;
  const flat = (list: Inline[]): string =>
    list.map((i) => ('inside' in i ? flat(i.inside) : 'text' in i ? i.text : mentionPlace(i.at))).join('');
  return parseBlocks(text)
    .map((b) => (b.kind === 'number' ? `${b.number}. ` : b.kind === 'bullet' ? '• ' : '') + flat(b.inside))
    .join('\n');
}
