import { LannerTransportError, type ClipChoice, type GifPage } from './types';

const PAGE = 24;
const WAIT_MS = 15_000;

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const link = (value: unknown) => (text(value)?.startsWith('https://') ? (value as string) : undefined);

function clipOf(item: unknown): ClipChoice[] {
  const { id, title, alt_text: alt, images } = obj(item);
  const original = obj(obj(images).original);
  const small = obj(obj(images).fixed_width);
  const best = link(original.mp4) ? original : small;
  const url = link(best.mp4);
  const width = Number(best.width);
  const height = Number(best.height);
  if (!text(id) || !url || !(width > 0) || !(height > 0)) return [];
  return [
    {
      id: `giphy:${String(id)}`,
      label: text(alt) ?? text(title) ?? 'GIF',
      url,
      previewUrl: link(small.mp4),
      thumbUrl: link(obj(obj(images).fixed_width_still).url),
      mimeType: 'video/mp4',
      sizeBytes: Number(best.mp4_size) || 0,
      width,
      height,
    },
  ];
}

/** One page from GIPHY: what fits the words, or what is popular now without any. */
export async function searchGiphy(key: string, query = '', cursor = '0'): Promise<GifPage> {
  const words = query.trim();
  const url = new URL(`https://api.giphy.com/v1/gifs/${words ? 'search' : 'trending'}`);
  url.search = new URLSearchParams({
    api_key: key,
    ...(words && { q: words }),
    limit: String(PAGE),
    offset: cursor,
    rating: 'pg-13',
  }).toString();

  let status = 0;
  let body: Json = {};
  try {
    const answer = await fetch(url, {
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
      signal: AbortSignal.timeout(WAIT_MS),
    });
    status = answer.status;
    body = obj(await answer.json().catch(() => null));
  } catch {
    throw new LannerTransportError({ code: 'DISCONNECTED', message: 'GIPHY can’t be reached.', retryable: true });
  }
  if (status === 401 || status === 403) {
    throw new LannerTransportError({ code: 'UNAUTHORIZED', message: 'GIPHY did not accept the key.', retryable: false });
  }
  if (status === 429) {
    throw new LannerTransportError({ code: 'RATE_LIMITED', message: 'Too many searches with this key.', retryable: true });
  }
  if (status !== 200 || !Array.isArray(body.data)) {
    throw new LannerTransportError({ code: 'INTERNAL', message: 'GIPHY had a problem.', retryable: true });
  }
  const end = Number(cursor) + body.data.length;
  const more = body.data.length > 0 && end < (Number(obj(body.pagination).total_count) || 0);
  return { items: body.data.flatMap(clipOf), nextCursor: more ? String(end) : undefined };
}

/** Kept in this window only, never sent to anybody but GIPHY. */
const GIF_KEY = 'lanner.giphy-key';
export function savedGifKey(): string | null {
  try {
    return localStorage.getItem(GIF_KEY);
  } catch {
    return null;
  }
}

export function saveGifKey(key: string | null): void {
  if (key) localStorage.setItem(GIF_KEY, key);
  else localStorage.removeItem(GIF_KEY);
}
