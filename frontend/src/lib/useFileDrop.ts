import { useCallback, useEffect, useRef, useState } from 'react';
import { useLannerStore } from '@/store/useLannerStore';

/** Long enough to pass over a chat on the way to another one. */
const OPEN_AFTER_MS = 450;

export interface DroppedFiles {
  chatId: string;
  files: File[];
}

/**
 * Files dragged over the window. Resting on a chat in the list opens it; they
 * can be let go there, or anywhere on the open conversation. Anywhere else
 * nothing happens: without this the browser would leave the app to show the file.
 */
export function useFileDrop(openChatId: string | null, onOpenChat: (chatId: string) => void) {
  const [overPane, setOverPane] = useState(false);
  const [dropped, setDropped] = useState<DroppedFiles | null>(null);
  const now = useRef({ openChatId, onOpenChat });
  useEffect(() => {
    now.current = { openChatId, onOpenChat };
  });

  useEffect(() => {
    let row: HTMLElement | null = null;
    let timer = 0;
    const point = (next: HTMLElement | null) => {
      if (next === row) return;
      window.clearTimeout(timer);
      row?.removeAttribute('data-drop');
      row = next;
      if (!next) return;
      next.setAttribute('data-drop', '');
      timer = window.setTimeout(() => {
        const { chatId: id, community } = next.dataset;
        // Resting on a folded community shows its groups
        if (community) useLannerStore.getState().setCommunityOpen(community, true);
        if (id && id !== now.current.openChatId) now.current.onOpenChat(id);
      }, OPEN_AFTER_MS);
    };
    const end = () => {
      point(null);
      setOverPane(false);
    };
    const placeOf = (e: DragEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      return {
        row: el?.closest<HTMLElement>('[data-chat-id], [data-community]') ?? null,
        pane: now.current.openChatId !== null && Boolean(el?.closest('main')),
      };
    };
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const place = placeOf(e);
      point(place.row);
      setOverPane(place.pane);
      e.dataTransfer!.dropEffect = place.row?.dataset.chatId || place.pane ? 'copy' : 'none';
    };
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) end();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const place = placeOf(e);
      const chatId = place.row?.dataset.chatId ?? (place.pane ? now.current.openChatId : null);
      const files = [...(e.dataTransfer?.files ?? [])];
      end();
      if (!chatId || files.length === 0) return;
      if (chatId !== now.current.openChatId) now.current.onOpenChat(chatId);
      setDropped({ chatId, files });
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      end();
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const taken = useCallback(() => setDropped(null), []);
  return { overPane, dropped, taken };
}
