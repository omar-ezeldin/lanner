import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchGiphy } from './giphy';

const item = (id: string) => ({
  id,
  title: 'A cat',
  images: {
    original: { mp4: `https://media.giphy.com/${id}.mp4`, width: '480', height: '270', mp4_size: '9000' },
    fixed_width: { mp4: `https://media.giphy.com/${id}-s.mp4`, width: '200', height: '113' },
    fixed_width_still: { url: `https://media.giphy.com/${id}.gif` },
  },
});
const answer = (status: number, body: unknown) => {
  const fetched = vi.fn(async (_url: URL) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetched);
  return fetched;
};
afterEach(() => vi.unstubAllGlobals());

describe('searchGiphy', () => {
  it('reads a page and says where the next one starts', async () => {
    const fetched = answer(200, { data: [item('a'), { id: 'broken' }], pagination: { total_count: 40 } });
    const page = await searchGiphy('KEY', ' قطة & cat ');
    expect(page.nextCursor).toBe('2');
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: 'giphy:a', width: 480, height: 270, sizeBytes: 9000 });
    const url = fetched.mock.calls[0]![0];
    expect(url.pathname).toBe('/v1/gifs/search');
    expect(url.searchParams.get('q')).toBe('قطة & cat');
  });

  it('asks for the popular ones without words, and ends', async () => {
    const fetched = answer(200, { data: [item('a')], pagination: { total_count: 1 } });
    expect((await searchGiphy('KEY')).nextCursor).toBeUndefined();
    expect(fetched.mock.calls[0]![0].pathname).toBe('/v1/gifs/trending');
  });

  it('tells a wrong key from other trouble', async () => {
    answer(401, {});
    await expect(searchGiphy('KEY')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    answer(429, {});
    await expect(searchGiphy('KEY')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    answer(200, { nothing: true });
    await expect(searchGiphy('KEY')).rejects.toMatchObject({ code: 'INTERNAL' });
  });
});
