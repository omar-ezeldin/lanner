import { useLayoutEffect } from 'react';
import { findWords } from '@/lib/findWords';
import { useLannerStore } from '@/store/useLannerStore';

const NAMES = ['found', 'found-now'] as const;

/** The searched words inside one text. It can be in many pieces: links, bold parts. */
function rangesIn(text: Element, query: string): Range[] {
  const nodes: { node: Text; from: number }[] = [];
  const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  let all = '';
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    nodes.push({ node, from: all.length });
    all += node.data;
  }
  const put = (at: number, end: boolean) => {
    const piece = nodes.filter((n) => (end ? n.from < at : n.from <= at)).pop()!;
    return [piece.node, at - piece.from] as const;
  };
  return findWords(all, query).map(([a, b]) => {
    const range = document.createRange();
    range.setStart(...put(a, false));
    range.setEnd(...put(b, true));
    return range;
  });
}

/**
 * Marks what was searched for in the messages on the screen. The browser paints
 * it over the letters, so no message is drawn again for it. Runs after every
 * drawing of the list, which is when other messages come into view.
 */
export function useFoundWords(listRef: React.RefObject<HTMLElement | null>, chatId: string): void {
  const found = useLannerStore((s) => (s.found?.chatId === chatId ? s.found : null));
  const can = typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && 'highlights' in CSS;
  useLayoutEffect(() => {
    if (!can || !found || !listRef.current) return;
    const others: Range[] = [];
    const now: Range[] = [];
    for (const text of listRef.current.querySelectorAll('[data-text], [data-find]')) {
      const here = text.closest<HTMLElement>('[data-message-id]')?.dataset.messageId === found.messageId;
      (here ? now : others).push(...rangesIn(text, found.query));
    }
    CSS.highlights.set('found', new Highlight(...others));
    CSS.highlights.set('found-now', new Highlight(...now));
  });
  useLayoutEffect(() => {
    if (!can || !found) return;
    return () => NAMES.forEach((name) => CSS.highlights.delete(name));
  }, [can, found]);
}
