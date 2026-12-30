import { audioLength, audioType } from '@/lib/audio';
import { filePreview, type FilePreview } from '@/lib/filePreview';
import type { Drawing } from '@/lib/marks';
import { videoFrame } from '@/lib/videoFrame';
import type { MediaAttachment } from '@/transport';

/** A file that was chosen, pasted or dropped, and not sent yet. */
export interface Attached {
  id: number;
  file: File;
  url: string;
  kind: 'image' | 'video' | 'audio' | 'document';
  /** A video's first picture. */
  thumbUrl?: string;
  durationMs?: number;
  /** A document's; its first page is `thumbUrl`. */
  pageCount?: number;
  width: number;
  height: number;
  /** The photo without what was drawn on it, and the drawing: it can be changed again. */
  original?: { file: File; url: string };
  drawing?: Drawing;
  /** Can be opened only once. */
  once?: boolean;
}

/** WhatsApp has this for photos and for the videos its phones play. */
export const canBeOnce = ({ kind, file }: Attached) =>
  kind === 'image' || (kind === 'video' && /^video\/(mp4|3gpp)/.test(file.type));

let lastId = 0;
export const release = ({ url, original }: Attached) => {
  URL.revokeObjectURL(url);
  if (original) URL.revokeObjectURL(original.url);
};

export async function readAttached(file: File, asFile: boolean): Promise<Attached> {
  const url = URL.createObjectURL(file);
  const plain: Attached = { id: ++lastId, file, url, kind: 'document', width: 0, height: 0 };
  // However it was chosen: a sound is there to be played
  if (audioType(file.type, file.name)) return { ...plain, kind: 'audio', durationMs: (await audioLength(url)) || undefined };
  return asFile ? plain : readPicture(plain);
}

async function readPicture(plain: Attached): Promise<Attached> {
  const { file, url } = plain;
  if (file.type.startsWith('video/')) return readVideo(plain);
  if (!file.type.startsWith('image/')) return plain;
  return new Promise((resolve) => {
    const probe = new Image();
    probe.onload = () =>
      resolve({ ...plain, kind: 'image', width: probe.naturalWidth, height: probe.naturalHeight });
    probe.onerror = () => resolve(plain);
    probe.src = url;
  });
}

/** What a file shows of itself. A photo sent as a file is its own picture. */
export async function previewOf(plain: Attached): Promise<FilePreview | null> {
  if (!/^(image|video)\//.test(plain.file.type)) return filePreview(plain.file);
  const { kind, url, thumbUrl, width, height } = await readPicture(plain);
  return kind === 'document' ? null : { thumbUrl: thumbUrl ?? url, width, height };
}

/** Its size, its length and a picture of it. A video this browser can't show goes as a file. */
async function readVideo(plain: Attached): Promise<Attached> {
  const frame = await videoFrame(plain.url);
  return frame ? { ...plain, kind: 'video', ...frame } : plain;
}

/** The same as something to send. */
export const asMedia = ({ file, url, kind, thumbUrl, durationMs, pageCount, width, height }: Attached, caption: string): MediaAttachment => ({
  mediaId: '',
  kind,
  mimeType: (kind === 'audio' && audioType(file.type, file.name)) || file.type || 'application/octet-stream',
  fileName: file.name,
  caption: caption || undefined,
  sizeBytes: file.size,
  width: width || undefined,
  height: height || undefined,
  durationMs,
  pageCount,
  thumbUrl: kind === 'image' ? url : thumbUrl,
  fullUrl: url,
});
