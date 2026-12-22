import type { EmojiList } from '@/lib/suggest';

let kept: Promise<EmojiList> | null = null;

/** Another font: what can be drawn may be different now. */
export function forgetEmojiList(): void {
  kept = null;
}

/** Every emoji that can be drawn here. */
export function loadEmojiList(): Promise<EmojiList> {
  kept ??= import('@/data/emoji.json').then((file) => {
    const all = file.default as unknown as EmojiList;
    const drawn = drawer();
    // Asking for each of them would take long. The old ones are everywhere; the flags of England, Scotland and Wales aren't
    return drawn ? all.filter(([emoji, , , , , isNew]) => (!isNew && !emoji.startsWith('🏴\u{E0067}')) || drawn(emoji)) : all;
  });
  kept.catch(() => (kept = null));
  return kept;
}

/** Tells whether an emoji comes out as one picture: not as an empty box, and not in its parts. */
function drawer(): ((emoji: string) => boolean) | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 24;
  const ctx = canvas.getContext?.('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.font = `16px ${getComputedStyle(document.body).fontFamily}`;
  ctx.textBaseline = 'top';
  const one = ctx.measureText('😀').width;
  const draw = (emoji: string) => {
    ctx.clearRect(0, 0, 24, 24);
    ctx.fillText(emoji, 2, 2);
    return ctx.getImageData(0, 0, 24, 24).data;
  };
  const blackFlag = draw('🏴').join();
  return (emoji) => {
    if (ctx.measureText(emoji).width > one * 1.4) return false;
    const data = draw(emoji);
    // A flag that isn't known comes out as the black one
    if (emoji.startsWith('🏴') && data.join() === blackFlag) return false;
    // The box for "not known" is black, a picture has a colour somewhere
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! > 100 && Math.max(data[i]!, data[i + 1]!, data[i + 2]!) - Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > 24) return true;
    }
    return false;
  };
}

/** 0 is the yellow one, 1 to 5 from light to dark. */
export function inSkin(emoji: string, skin: number): string {
  if (!skin) return emoji;
  const [first, ...rest] = [...emoji];
  return first + String.fromCodePoint(0x1f3fa + skin) + (rest[0] === '\uFE0F' ? rest.slice(1) : rest).join('');
}

const KEY = 'lanner.skin';
export function keptSkin(): number {
  try {
    const n = Number(localStorage.getItem(KEY));
    return n >= 1 && n <= 5 ? n : 0;
  } catch {
    return 0;
  }
}
export function keepSkin(skin: number): void {
  try {
    localStorage.setItem(KEY, String(skin));
  } catch {
    // Only until the window closes then
  }
}
