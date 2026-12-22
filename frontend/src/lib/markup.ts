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
  `\`\`\`([^]+?)\`\`\`|\`([^\`\\n]+)\`|(https?:\\/\\/[^\\s<>)"']+)|(\\b\\d+(?:\\.\\d+)?[×x](?![\\p{L}\\p{N}]))|([\\ue000-\\uefff])|${EMPHASIS.replaceAll('\\1', '\\6')}`,
  'gu',
);

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let from = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > from) out.push({ kind: 'text', text: text.slice(from, m.index) });
    from = m.index + m[0].length;
    const code = m[1] ?? m[2];
    if (code !== undefined) out.push({ kind: 'code', text: code.replace(/^\n|\n$/g, '') });
    else if (m[3]) out.push({ kind: 'link', text: m[3] });
    else if (m[4]) out.push({ kind: 'size', text: m[4] });
    else if (m[5]) out.push({ kind: 'mention', at: m[5].charCodeAt(0) - PLACE });
    else out.push({ kind: NAMES[m[6] as keyof typeof NAMES], inside: parseInline(m[7]!) });
  }
  if (from < text.length) out.push({ kind: 'text', text: text.slice(from) });
  return out;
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

/** The same text without its marks, for one line in the chat list. */
export function withoutMarks(text: string): string {
  if (!/[*_~`>]/.test(text)) return text;
  const flat = (list: Inline[]): string =>
    list.map((i) => ('inside' in i ? flat(i.inside) : 'text' in i ? i.text : mentionPlace(i.at))).join('');
  return parseBlocks(text)
    .map((b) => (b.kind === 'number' ? `${b.number}. ` : b.kind === 'bullet' ? '• ' : '') + flat(b.inside))
    .join('\n');
}
