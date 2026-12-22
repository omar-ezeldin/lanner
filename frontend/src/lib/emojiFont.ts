import { forgetEmojiList } from '@/lib/emojiList';

/**
 * Emoji from a font file of the person's own. It is kept in this app's storage on this
 * computer and goes nowhere else: such fonts belong to others, so none comes with Lanner.
 */
const FAMILY = 'Lanner Emoji'; // first in every list of fonts (index.css)
const MOST_BYTES = 120 * 1024 * 1024;
// Only emoji. Digits, © and ™ are in such fonts too, and must stay letters
const RANGE =
  'U+200D, U+20E3, U+FE0F, U+203C, U+2049, U+2139, U+2194-21AA, U+231A-23FF, U+24C2, U+25AA-25FE, U+2600-27BF, U+2934-2935, U+2B05-2B55, U+3030, U+303D, U+3297, U+3299, U+1F000-1FAFF, U+E0020-E007F';
const PICTURES = new Set(['CBDT', 'COLR', 'sbix', 'SVG ']);

interface Kept {
  name: string;
  file: Blob;
}

function storage<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((done, failed) => {
    const open = indexedDB.open('lanner-emoji', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('font');
    open.onerror = () => failed(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const t = db.transaction('font', mode);
      const request = work(t.objectStore('font'));
      t.oncomplete = () => {
        db.close();
        done(request.result as T);
      };
      t.onabort = t.onerror = () => {
        db.close();
        failed(t.error);
      };
    };
  });
}

let shown: FontFace | null = null;

async function show(file: Blob): Promise<void> {
  const url = URL.createObjectURL(file);
  try {
    const font = new FontFace(FAMILY, `url(${url})`, { unicodeRange: RANGE, weight: '1 1000' });
    await font.load();
    if (shown) document.fonts.delete(shown);
    document.fonts.add(font);
    shown = font;
    forgetEmojiList();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A font with pictures in it: letters alone would replace the emoji by nothing. */
async function hasPictures(file: Blob): Promise<boolean> {
  const head = new DataView(await file.slice(0, 12 + 16 * 64).arrayBuffer());
  if (head.byteLength < 12 || ![0x00010000, 0x4f54544f, 0x74727565].includes(head.getUint32(0))) return false;
  for (let i = 0; i < head.getUint16(4) && 28 + i * 16 <= head.byteLength; i += 1) {
    const at = 12 + i * 16;
    if (PICTURES.has(String.fromCharCode(...[0, 1, 2, 3].map((n) => head.getUint8(at + n))))) return true;
  }
  return false;
}

/** At the start. Without a file, or with one that broke, the computer's own emoji stay. */
export async function loadEmojiFont(): Promise<void> {
  try {
    const kept = await storage<Kept | undefined>('readonly', (s) => s.get('own'));
    if (kept) await show(kept.file);
  } catch {
    // The usual ones
  }
}

export async function emojiFontName(): Promise<string | null> {
  try {
    return (await storage<Kept | undefined>('readonly', (s) => s.get('own')))?.name ?? null;
  } catch {
    return null;
  }
}

/** Says what is wrong, in words for the person, or nothing. */
export async function takeEmojiFile(file: File): Promise<string | null> {
  if (file.size > MOST_BYTES) return 'This file is too big for an emoji font.';
  if (!(await hasPictures(file).catch(() => false))) return 'This isn’t a font with emoji in it. It has to be a .ttf or .otf file.';
  try {
    await show(file);
  } catch {
    return 'This font can’t be shown here. It may be damaged, or your browser can’t draw this kind.';
  }
  try {
    // A copy: the file itself may be moved later
    await storage('readwrite', (s) => s.put({ name: file.name, file: new Blob([file], { type: 'font/ttf' }) }, 'own'));
    void navigator.storage?.persist?.();
    return null;
  } catch {
    return 'It works now, but couldn’t be saved for the next start. Is the disk full?';
  }
}

export async function removeEmojiFont(): Promise<void> {
  if (shown) document.fonts.delete(shown);
  shown = null;
  forgetEmojiList();
  await storage('readwrite', (s) => s.delete('own'));
}
