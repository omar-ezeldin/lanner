import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { VideoPlayer } from '@/components/modals/VideoPlayer';
import type { MediaItem } from '@/transport';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('goes on when the sharp file takes the place of the small one', () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const v = { mediaId: 'P', messageId: 'P', chatId: 'c', kind: 'video', category: 'media', mimeType: 'video/mp4', sizeBytes: 100,
    senderName: 'Anna', createdAt: '2026-12-31T00:00:00Z', url: '/api/file?messageId=P' } as MediaItem;
  const { container, rerender } = render(<VideoPlayer video={v} on />);
  const el = container.querySelector('video')!;
  el.currentTime = 42;
  el.dispatchEvent(new Event('timeupdate', { bubbles: true }));
  play.mockClear();
  rerender(<VideoPlayer video={{ ...v, url: `${v.url}&copy=H`, sizeBytes: 900 }} on />);
  el.currentTime = 0; // what a browser does when the address changes
  el.dispatchEvent(new Event('loadedmetadata'));
  expect(play).toHaveBeenCalled();
  expect(el.currentTime).toBe(42);
});
