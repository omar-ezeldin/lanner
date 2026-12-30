import { bareName } from '@/lib/format';
import type { ChatSummary, ChatParticipant, Mention } from '@/transport';

/** What is being typed at the cursor: `@` and a name, or `:` and an emoji's name. */
export interface Typed {
  kind: 'mention' | 'emoji';
  /** Where its `@` or `:` stands. */
  start: number;
  query: string;
}

/** Without accents, case, or the letters Arabic writes in more than one way. */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ـ/g, '');
}

/** Not in an email address (a@b), a time (10:30), or an address (https:). */
export function typedAt(text: string, cursor: number): Typed | null {
  const before = text.slice(Math.max(0, cursor - 80), cursor);
  // Alone it opens the list; stuck to a word (like this:) it is a colon
  const emoji = /(?:^|[\s(])(:([\p{L}\p{N}_+-]{0,30}))$/u.exec(before);
  if (emoji) return { kind: 'emoji', start: cursor - emoji[1]!.length, query: emoji[2]! };
  const mention = /(?:^|[^\p{L}\p{N}_@.])[وفبلك]?(@([^@\n]{0,40}))$/u.exec(before);
  if (mention) return { kind: 'mention', start: cursor - mention[1]!.length, query: mention[2]! };
  return null;
}

export const EVERYONE: Mention = { id: 'all', name: 'all' };
const EVERYONE_WORDS = ['all', 'everyone', 'الكل', 'الجميع'].map(plain);
/** In a bigger group only its admins can. */
const EVERYONE_LIMIT = 32;

export const canMentionAll = (people: ChatParticipant[]) =>
  people.length <= EVERYONE_LIMIT || people.some((p) => p.id === 'me' && p.role === 'admin');

/** The two in a chat that isn't a group. */
export const pairOf = (chat: ChatSummary, me: string): ChatParticipant[] =>
  chat.isGroup || chat.isSelfChat
    ? []
    : [
        { id: chat.id, displayName: chat.title, phoneNumber: '', avatarColor: chat.avatarColor, avatarUrl: chat.avatarUrl, role: 'member' },
        { id: 'me', displayName: me, phoneNumber: '', avatarColor: '', role: 'member' },
      ];

/** `recent`: who wrote lately, the last one first. `direct`: a chat of two, where you are named too and "all" isn't. */
export function findPeople(people: ChatParticipant[], query: string, recent: string[] = [], direct = false): Mention[] {
  // "@ " is somebody who writes about something else
  if (query.startsWith(' ')) return [];
  const q = plain(query);
  const others = people.filter((p) => direct || p.id !== 'me');
  // Already written out: what follows is the message
  if (others.some((p) => q.startsWith(`${plain(bareName(p.displayName))} `)) || /^all\s/.test(q)) return [];
  const place = (p: ChatParticipant) => {
    const at = recent.indexOf(p.id);
    return at < 0 ? recent.length : at;
  };
  const found = others
    .map((p) => {
      const name = plain(bareName(p.displayName));
      const rank = name.startsWith(q) ? 0 : name.split(/\s+/).some((word) => word.startsWith(q)) ? 1 : 2;
      return { p, rank };
    })
    .filter(({ rank }) => rank < 2)
    .sort((a, b) => a.rank - b.rank || Number(a.p.id === 'me') - Number(b.p.id === 'me') || place(a.p) - place(b.p))
    .map(({ p }) => ({ id: p.id, name: bareName(p.displayName) }));
  if (direct || !canMentionAll(people)) return found;
  if (q === '') return [...found, EVERYONE];
  return EVERYONE_WORDS.some((word) => word.startsWith(q)) ? [EVERYONE, ...found] : found;
}

/** Who a finished text mentions. `picked`: whom the list gave, for two with one name. */
export function mentionsIn(text: string, people: ChatParticipant[], picked: Mention[] = [], direct = false): Mention[] {
  const known = [
    ...picked,
    ...people.filter((p) => direct || p.id !== 'me').map((p) => ({ id: p.id, name: bareName(p.displayName) })),
    ...(!direct && canMentionAll(people) ? [EVERYONE] : []),
  ].sort((a, b) => b.name.length - a.name.length);
  const found = new Map<string, Mention>();
  for (const part of splitMentions(text, known)) if (typeof part !== 'string') found.set(part.id, part);
  return [...found.values()];
}

/** The text in pieces: what is a mention, and what stands between them. */
export function splitMentions(text: string, known: Mention[]): Array<string | Mention> {
  const parts: Array<string | Mention> = [];
  let from = 0;
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    // "و@name" is "and @name"
    if (/[\p{L}\p{N}_.]$/u.test(text.slice(0, at)) && !/(?:^|[^\p{L}\p{N}_.@])[وفبلك]$/u.test(text.slice(0, at))) continue;
    const hit = known.find(
      (m) => text.startsWith(m.name, at + 1) && !/^[\p{L}\p{N}_]/u.test(text.slice(at + 1 + m.name.length)),
    );
    if (!hit) continue;
    if (at > from) parts.push(text.slice(from, at));
    parts.push(hit);
    from = at + 1 + hit.name.length;
    at = from - 1;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

export interface EmojiHit {
  emoji: string;
  name: string;
}
export type EmojiList = Array<[emoji: string, names: string, words: string, group?: number, takesSkin?: number, isNew?: number]>;

/** Until something is used: what most people send most. */
const USUAL = ['😂', '❤️', '👍', '🙏', '😭', '😍', '🔥', '🎉'];

/** For a `:` alone. */
function usualEmoji(list: EmojiList, recent: string[], most: number): EmojiHit[] {
  const bare = (emoji: string) => emoji.replace(/\uFE0F/g, '');
  const names = new Map(list.map(([emoji, all]) => [bare(emoji), all.split(' ').find((n) => /^[a-z]/.test(n)) ?? all]));
  return [...new Set([...recent, ...USUAL].map(bare))]
    .filter((emoji) => names.has(emoji))
    .slice(0, most)
    .map((emoji) => ({ emoji: list.find(([e]) => bare(e) === emoji)![0], name: names.get(emoji)! }));
}

/** What people write, and what they mean by it. */
const SLANG: Record<string, string> = {
  lol: '😂', lmao: '😂', haha: '😂', rofl: '🤣', xd: '😆', dead: '💀', cry: '😭', sad: '😢', love: '❤️', ok: '👌',
  yes: '👍', no: '👎', thanks: '🙏', please: '🙏', party: '🥳', wow: '😮', omg: '😱', think: '🤔', cool: '😎',
  bye: '👋', hi: '👋', clap: '👏', strong: '💪', done: '✅', wtf: '😳', sorry: '🙏',
};

/** The best names first; of equals, what was used lately. */
export function findEmoji(list: EmojiList, query: string, recent: string[] = [], most = 8): EmojiHit[] {
  if (!query) return usualEmoji(list, recent, most);
  const q = plain(query).replace(/-/g, '_');
  const hits: Array<EmojiHit & { rank: number }> = [];
  for (const [emoji, names, words] of list) {
    const all = names.split(' ');
    let rank = 9;
    let name = all[0]!;
    const better = (r: number, n = name) => {
      if (r < rank) [rank, name] = [r, n];
    };
    if (SLANG[q] === emoji) better(0);
    for (const n of all) {
      if (n === q) better(1, n);
      else if (n.startsWith(q)) better(3, n);
      else if (n.includes(`_${q}`)) better(4, n);
    }
    if (` ${words} `.includes(` ${q} `)) better(5);
    else if (` ${words}`.includes(` ${q}`)) better(6);
    if (rank < 9) hits.push({ emoji, name, rank: recent.includes(emoji) && rank > 1 ? 2 : rank });
  }
  return hits
    // The plain one before its relatives: heart, then heart eyes
    .sort((a, b) => a.rank - b.rank || a.name.length - b.name.length)
    .slice(0, most)
    .map(({ emoji, name }) => ({ emoji, name }));
}
