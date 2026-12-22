export interface VideoFrame {
  thumbUrl: string;
  width: number;
  height: number;
  durationMs?: number;
}

/** A picture out of a video near its start, with its size and length. Nothing when this browser can't show it. */
export function videoFrame(url: string, limitMs = 5000): Promise<VideoFrame | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const give = (result: VideoFrame | null) => {
      window.clearTimeout(limit);
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      resolve(result);
    };
    const limit = window.setTimeout(() => give(null), limitMs);
    video.muted = true;
    video.preload = 'auto';
    video.onerror = () => give(null);
    video.onloadeddata = () => {
      // The very first picture is often black
      video.currentTime = Math.min(0.3, (Number.isFinite(video.duration) ? video.duration : 0) / 2);
    };
    video.onseeked = () => {
      const { videoWidth: width, videoHeight: height } = video;
      if (!width || !height) return give(null);
      const scale = Math.min(1, 720 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      give({
        thumbUrl: canvas.toDataURL('image/jpeg', 0.8),
        width,
        height,
        durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined,
      });
    };
    video.src = url;
  });
}

/** A larger one isn't fetched only for its picture. */
const MOST_BYTES = 32 * 1024 * 1024;
const frames = new Map<string, Promise<string | null>>();
let last: Promise<unknown> = Promise.resolve();

/** The picture of a video that came without one. One after the other, and each only once. */
export function frameOf(url: string, sizeBytes = 0): Promise<string | null> {
  const known = frames.get(url);
  if (known) return known;
  if (sizeBytes > MOST_BYTES) return Promise.resolve(null);
  const next = last.then(async () => (await videoFrame(url, 15_000))?.thumbUrl ?? null);
  last = next;
  frames.set(url, next);
  // It may only have been offline
  void next.then((there) => there ?? frames.delete(url));
  return next;
}
