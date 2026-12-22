const KEY = 'lanner-list-width';

export const LIST_WIDTH = { least: 260, most: 520, usual: 340 } as const;

export const fitListWidth = (px: number) => Math.round(Math.min(LIST_WIDTH.most, Math.max(LIST_WIDTH.least, px)));

/** What is wished for, as far as a small window leaves room for the chat. */
export const listWidthCss = (px: number) => `min(${px}px, max(240px, 100vw - 480px))`;

export function savedListWidth(): number {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return saved ? fitListWidth(saved) : LIST_WIDTH.usual;
  } catch {
    return LIST_WIDTH.usual;
  }
}

export function saveListWidth(px: number): void {
  try {
    localStorage.setItem(KEY, String(px));
  } catch {
    // Then it lasts until Lanner is closed
  }
}
