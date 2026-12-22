import { useEffect, type RefObject } from 'react';

/** Below this nobody sees it. */
const LEAST_MS = 30;
const MOST_KEPT = 45;

/**
 * Shows a video's picture as much later as its sound is heard: each frame is kept and drawn on the canvas over it when
 * its time has come. Without a delay the canvas stays away and the video shows itself.
 */
export function useLatePicture(videoRef: RefObject<HTMLVideoElement | null>, canvasRef: RefObject<HTMLCanvasElement | null>, delay: number): void {
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || delay < LEAST_MS || typeof video.requestVideoFrameCallback !== 'function') return;
    const g = canvas.getContext('2d');
    if (!g) return;
    let kept: Array<{ due: number; picture: ImageBitmap }> = [];
    let asked = 0;
    let frame = 0;
    let gone = false;
    let turn = 0;
    const empty = () => {
      turn += 1;
      for (const k of kept) k.picture.close();
      kept = [];
    };
    const draw = () => {
      frame = 0;
      const now = performance.now();
      let last: ImageBitmap | undefined;
      while (kept[0] && kept[0].due <= now) {
        last?.close();
        last = kept.shift()!.picture;
      }
      if (last) {
        if (canvas.width !== last.width || canvas.height !== last.height) {
          canvas.width = last.width;
          canvas.height = last.height;
        }
        g.drawImage(last, 0, 0);
        last.close();
        canvas.hidden = false;
      }
      if (kept.length) frame = requestAnimationFrame(draw);
    };
    const take = () => {
      asked = video.requestVideoFrameCallback(take);
      const mine = turn;
      // Standing still, or moved by hand: that picture is wanted at once
      const due = performance.now() + (video.paused || video.seeking ? 0 : delay);
      const most = Math.min(1, 1600 / Math.max(1, video.videoWidth));
      createImageBitmap(video, { resizeWidth: Math.max(1, Math.round(video.videoWidth * most)), resizeHeight: Math.max(1, Math.round(video.videoHeight * most)) }).then(
        (picture) => {
          if (gone || mine !== turn || kept.length >= MOST_KEPT) return picture.close();
          kept.push({ due, picture });
          frame ||= requestAnimationFrame(draw);
        },
        () => {
          canvas.hidden = true;
        },
      );
    };
    asked = video.requestVideoFrameCallback(take);
    video.addEventListener('seeking', empty);
    return () => {
      gone = true;
      video.cancelVideoFrameCallback(asked);
      video.removeEventListener('seeking', empty);
      cancelAnimationFrame(frame);
      empty();
      canvas.hidden = true;
    };
  }, [canvasRef, delay, videoRef]);
}
