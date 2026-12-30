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
  // Another sticker, or the way is open again: from the beginning
  useEffect(() => {
    setNow((was) => (was.url === url && was.missing !== 'now' ? was : { url, asked: was.url === url ? was.asked + 1 : 0, missing: null }));
    return () => window.clearTimeout(timer.current);
  }, [url, connected]);

  const round = useRef(0);
  const src = stickerPicture(url);
  const onError = () => {
    if (!src || !url?.startsWith('/api/')) return setNow((was) => ({ ...was, missing: 'gone' }));
    const wait = ASK_AGAIN_MS[round.current];
    void askForSticker(src).then((is) => {
      if (is === 'gone') return setNow((was) => ({ ...was, missing: 'gone' }));
      if (wait === undefined) {
        round.current = 0;
        return setNow((was) => ({ ...was, missing: 'now' }));
      }
      round.current += 1;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setNow((was) => ({ ...was, asked: was.asked + 1 })), is === 'here' ? 0 : wait);
    });
  };
  return { src: src && now.asked ? `${src}${src.includes('?') ? '&' : '?'}asked=${now.asked}` : src, missing: now.missing, onError };
}
