import type { ClipChoice, MediaAttachment } from '@/transport';

/** Kept per account on this computer: one person's stickers are not the other's. */
const key = (accountId: string | null) => `lanner.favorite-stickers.${accountId ?? ''}`;

export function favoriteStickers(accountId: string | null): ClipChoice[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key(accountId)) ?? '[]');
    return Array.isArray(saved) ? saved.filter((c) => c && typeof c.url === 'string') : [];
  } catch {
    return [];
  }
}

export const isFavoriteSticker = (accountId: string | null, url: string) =>
  favoriteStickers(accountId).some((c) => c.url === url);

export function setFavoriteSticker(accountId: string | null, clip: ClipChoice, on: boolean): ClipChoice[] {
  const rest = favoriteStickers(accountId).filter((c) => c.url !== clip.url);
  const next = on ? [clip, ...rest] : rest;
  try {
    localStorage.setItem(key(accountId), JSON.stringify(next));
  } catch {
    // Private window: it lasts until the page is closed
  }
  return next;
}

export function stickerFrom(media: MediaAttachment): ClipChoice {
  const url = media.fullUrl ?? media.thumbUrl ?? '';
  return {
    id: url,
    label: media.caption ?? 'Sticker',
    url,
    thumbUrl: media.thumbUrl,
    soundUrl: media.soundUrl,
    mimeType: media.mimeType,
    sizeBytes: media.sizeBytes,
    width: media.width ?? 512,
    height: media.height ?? 512,
  };
}
