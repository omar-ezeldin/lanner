export type BidiDirection = 'rtl' | 'ltr';

export interface BidiProps {
  dir: BidiDirection;
  lang?: 'ar';
}

const LEADING_NOISE_PATTERNS = [
  /^\s+/,
  /^(?:https?:\/\/|www\.)[^\s<>)"']+/i,
  /^@[\p{L}\p{N}_.-]+/u,
  /^[^\p{L}@]+/u,
  /^@(?![\p{L}\p{N}_.-])/u,
];

const LETTER_REGEX = /\p{L}/u;
const RTL_RANGE_REGEX =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFE\u{1EE00}-\u{1EEFF}]/u;
const ARABIC_CHAR_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u0870-\u08FF\uFB50-\uFDFF\uFE70-\uFEFE\u{1EE00}-\u{1EEFF}]/u;

/**
 * Strips leading whitespace, URLs, and `@mentions` so directional detection
 * inspects the actual semantic prose of a message rather than prefixes.
 */
function stripLeadingPrefixes(input: string): string {
  let rest = input;
  let changed = true;

  while (changed && rest.length > 0) {
    changed = false;
    for (const pattern of LEADING_NOISE_PATTERNS) {
      const match = rest.match(pattern);
      if (match && match[0].length > 0) {
        rest = rest.slice(match[0].length);
        changed = true;
      }
    }
  }

  return rest;
}

/**
 * Detects natural reading direction (`'rtl'` or `'ltr'`) using the first strong
 * directional letter after skipping leading whitespace, URLs, `@mentions`,
 * numbers, emoji, and punctuation.
 */
export function detectTextDirection(text: string): BidiDirection {
  if (!text) {
    return 'ltr';
  }

  const candidate = stripLeadingPrefixes(text.slice(0, DECIDES));

  for (const ch of candidate) {
    if (!LETTER_REGEX.test(ch)) {
      continue;
    }
    return RTL_RANGE_REGEX.test(ch) ? 'rtl' : 'ltr';
  }

  return 'ltr';
}

/** The beginning decides. A giant message must not be read to its end for it. */
const DECIDES = 1000;

/**
 * Returns true if the text contains any Arabic script character.
 */
export function containsArabic(text: string): boolean {
  if (!text) {
    return false;
  }
  return ARABIC_CHAR_REGEX.test(text.slice(0, DECIDES));
}

/** Whom a message calls first says nothing about its own language, also when the name has two words. */
function withoutNames(text: string, named: ReadonlyArray<{ name: string }>): string {
  let rest = text;
  for (;;) {
    const at = rest.search(/[\p{L}@]/u);
    if (at < 0 || rest[at] !== '@') return rest;
    const hit = [...named].sort((a, b) => b.name.length - a.name.length).find((m) => m.name && rest.startsWith(m.name, at + 1));
    if (!hit) return rest;
    const after = rest.slice(at + 1 + hit.name.length);
    if (!/\p{L}/u.test(after)) return text; // only names: they decide
    rest = after;
  }
}

/**
 * Returns HTML attributes (`dir` and optional `lang="ar"`) appropriate for
 * rendering a message body, caption, quote preview, or search snippet.
 */
export function getBidiProps(text: string, named?: ReadonlyArray<{ name: string }>): BidiProps {
  const dir = detectTextDirection(named?.length ? withoutNames(text, named) : text);
  if (dir === 'rtl' && containsArabic(text)) {
    return { dir, lang: 'ar' };
  }
  return { dir };
}
