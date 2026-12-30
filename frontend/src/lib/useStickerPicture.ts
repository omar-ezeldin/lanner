import { useEffect, useRef, useState } from 'react';
import { stickerPicture } from '@/lib/stickerPicture';
import { askForSticker } from '@/transport/stickerFile';

/** WhatsApp may have deleted an old one. The phone is asked for it then, which can take a while. */
const ASK_AGAIN_MS = [3000, 6000, 12_000, 25_000];

/**
 * A sticker's picture, asked for again while it may still come. `missing` says why there is none: it is `gone`, or it
 * couldn't be loaded `now`, and then it is asked for once more when `connected` turns true.
 */
export function useStickerPicture(url: string | undefined, connected = true) {
  const [now, setNow] = useState<{ url?: string; asked: number; missing: null | 'gone' | 'now' }>({ url, asked: 0, missing: null });
  const timer = useRef(0);
  const round = useRef(0);
  /** Which sticker it is about: an answer about the one before says nothing. */
  const turn = useRef(0);
  const waiting = useRef(false);
  const ask = () => {
    waiting.current = false;
    window.clearTimeout(timer.current);
    setNow((was) => ({ ...was, asked: was.asked + 1, missing: null }));
  };
  // Another sticker: from the beginning
  useEffect(() => {
    round.current = 0;
    setNow((was) => (was.url === url ? was : { url, asked: 0, missing: null }));
    return () => {
      turn.current += 1;
      waiting.current = false;
      window.clearTimeout(timer.current);
    };
  }, [url]);
  // The way is open again: what is missing, or would be asked for later, is asked for at once
  const missing = now.missing;
  useEffect(() => {
    if (!connected) return;
    round.current = 0;
    if (waiting.current || missing === 'now') ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const src = stickerPicture(url);
  const onError = () => {
    if (!src || !url?.startsWith('/api/')) return setNow((was) => ({ ...was, missing: 'gone' }));
    const about = turn.current;
    void askForSticker(src).then((is) => {
      if (about !== turn.current) return;
      if (is === 'gone') return setNow((was) => ({ ...was, missing: 'gone' }));
      const wait = ASK_AGAIN_MS[round.current];
      if (wait === undefined) {
        round.current = 0;
        return setNow((was) => ({ ...was, missing: 'now' }));
      }
      round.current += 1;
      waiting.current = true;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(ask, is === 'here' ? 0 : wait);
    });
  };
  return { src: src && now.asked ? `${src}${src.includes('?') ? '&' : '?'}asked=${now.asked}` : src, missing: now.missing, onError };
}
