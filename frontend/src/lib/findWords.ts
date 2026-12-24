import { normalizeSearchText } from './format';

const LETTER = /[\p{L}\p{N}]/u;
/** As the search itself reads a letter: small, one Arabic spelling, no vowel signs or accents. */
const plain = (letter: string) => normalizeSearchText(letter).normalize('NFD').replace(/\p{M}/gu, '');

/**
 * Where the searched words stand in a text, as [from, to). The search is by the
 * beginnings of words, so those are marked; a word that begins nowhere is marked
 * wherever it is.
 */
export function findWords(text: string, query: string): [number, number][] {
  const words = [...new Set(plain(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean))];
  if (words.length === 0) return [];
  // What is left of the text, and where each letter of it came from
  let read = '';
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const letter of text) {
    const piece = plain(letter);
    // A sign without a letter of its own belongs to the one before
    if (!piece && to.length > 0 && to[to.length - 1] === at) to[to.length - 1] = at + letter.length;
    for (let k = 0; k < piece.length; k += 1) {
      from.push(at);
      to.push(at + letter.length);
    }
    read += piece;
    at += letter.length;
  }
  const places: [number, number][] = [];
  for (const word of words) {
    const all: number[] = [];
    for (let i = read.indexOf(word); i !== -1; i = read.indexOf(word, i + word.length)) all.push(i);
    const begins = all.filter((i) => i === 0 || !LETTER.test(read[i - 1]!));
    for (const i of begins.length > 0 ? begins : all) places.push([from[i]!, to[i + word.length - 1]!]);
  }
  places.sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const place of places) {
    const last = joined[joined.length - 1];
    if (last && place[0] <= last[1]) last[1] = Math.max(last[1], place[1]);
    else joined.push(place);
  }
  return joined;
}
