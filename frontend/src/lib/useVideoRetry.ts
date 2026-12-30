import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

const WAITS = [700, 2500];

/**
 * A dropped connection must not end a video for good: it is loaded again twice
 * by itself, from where it was, and then by hand. The browser's error can't tell
 * a file that didn't arrive from one it can't play, so the type is asked for.
 */
export function useVideoRetry(ref: RefObject<HTMLVideoElement | null>, mimeType: string | undefined, onLoadAgain?: () => void) {
  const [failed, setFailed] = useState<false | 'load' | 'type'>(false);
  const tries = useRef(0);
  const timer = useRef(0);
  const again = useRef(onLoadAgain);
  again.current = onLoadAgain;
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const load = useCallback(() => {
    const video = ref.current;
    if (!video) return;
    const at = video.currentTime;
    setFailed(false);
    video.load();
    if (at > 0) video.addEventListener('loadedmetadata', () => (video.currentTime = at), { once: true });
    again.current?.();
  }, [ref]);

  const onError = useCallback(() => {
    if (mimeType && ref.current?.canPlayType(mimeType) === '') return setFailed('type');
    const wait = WAITS[tries.current];
    tries.current += 1;
    if (wait === undefined) setFailed('load');
    else timer.current = window.setTimeout(load, wait);
  }, [load, mimeType, ref]);

  const retry = useCallback(() => {
    tries.current = 0;
    load();
  }, [load]);

  /** It plays: the next drop gets its own tries. */
  const onLoaded = useCallback(() => {
    tries.current = 0;
    setFailed(false);
  }, []);

  return { failed, onError, onLoaded, retry };
}
