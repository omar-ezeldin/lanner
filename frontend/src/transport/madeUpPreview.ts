import type { LinkPreview } from './types';

/** A drawn picture, so that the demo asks no site for one. */
function drawn(width: number, height: number, sky: string, hill: string, sun: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${sky}"/><circle cx="${width * 0.7}" cy="${height * 0.38}" r="${height * 0.13}" fill="${sun}"/><path d="M0 ${height * 0.78}L${width * 0.3} ${height * 0.42}L${width * 0.52} ${height * 0.72}L${width * 0.72} ${height * 0.54}L${width} ${height * 0.8}V${height}H0Z" fill="${hill}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The demo looks nothing up. It says so, and shows how a site, a video and a reel look. */
export function madeUpPreview(url: string): LinkPreview | null {
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return null;
  }
  const host = at.hostname.replace(/^www\./, '');
  if (!host.includes('.') || host === 'nothing.example') return null;
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host))
    return { url, title: 'A video on YouTube', description: 'The demo makes this up. In the app you see the real title and picture.', thumbUrl: drawn(640, 360, '#2b3a52', '#17212f', '#e9b872'), width: 640, height: 360, video: true };
  if (/\/(reel|reels|shorts)\//.test(at.pathname))
    return { url, title: 'A reel', description: 'The demo makes this up. In the app you see the real title and picture.', thumbUrl: drawn(360, 640, '#5b3347', '#2c1a26', '#f0c9a0'), width: 360, height: 640, video: true };
  if (host === 'en.cppreference.com')
    return { url, title: 'std::unique_ptr', description: 'A smart pointer that owns another object and deletes it when it goes away.' };
  if (host === 'example.com' && at.pathname.startsWith('/recipes/'))
    return { url, title: 'Koshari for four, in one hour', description: 'Rice, lentils, pasta and far too many onions.', thumbUrl: drawn(640, 336, '#e8c48f', '#a5552f', '#fff1d6'), width: 640, height: 336 };
  return { url, title: `A page on ${host}`, description: 'The demo makes this up. In the app you see the real title and picture.', thumbUrl: drawn(640, 336, '#a9cfc0', '#2f6b57', '#fdf3d7'), width: 640, height: 336 };
}
