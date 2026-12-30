import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaAttachment, MessageRecord } from '@/transport';
import { quietNow } from '@/lib/oneSound';
import { useStickerPicture } from '@/lib/useStickerPicture';
import { RoundVideo, Sticker } from './Clip';

const message = { id: 'm', chatId: 'c', fromMe: false, reactions: [] } as unknown as MessageRecord;
const media = { mediaId: 'm', kind: 'sticker', fullUrl: '/api/file?messageId=m', caption: '' } as unknown as MediaAttachment;
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('a sticker that did not load', () => {
  let status = 503;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const picture = (c: HTMLElement) => c.querySelector('img')!;

  it('is asked for again while there is no connection', async () => {
    status = 503;
    const { container } = render(<Sticker message={message} media={media} />);
    const before = picture(container).src;
    fireEvent.error(picture(container));
    await settle(3100);
    expect(screen.queryByText('Sticker is gone')).toBeNull();
    expect(picture(container).src).not.toBe(before);
  });

  it('is asked for at once when the connection comes back while it waits', async () => {
    status = 503;
    const P = ({ on }: { on: boolean }) => {
      const { src, onError } = useStickerPicture('/api/file?messageId=m', on);
      return <img src={src} onError={onError} alt="" />;
    };
    const { container, rerender } = render(<P on={false} />);
    const first = picture(container).src;
    fireEvent.error(picture(container));
    await settle(1000);
    rerender(<P on />);
    await settle();
    expect(picture(container).src).not.toBe(first);
    const second = picture(container).src;
    fireEvent.error(picture(container));
    await settle(1000);
    rerender(<P on={false} />);
    await settle(3000);
    expect(picture(container).src).not.toBe(second);
  });

  it('is gone only when it is gone', async () => {
    status = 404;
    const { container } = render(<Sticker message={message} media={media} />);
    fireEvent.error(picture(container));
    await settle();
    expect(screen.getByText('Sticker is gone')).toBeTruthy();
  });
});

it('a round video ends when a recording begins', () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  render(<RoundVideo message={message} media={{ ...media, kind: 'video', mimeType: 'video/mp4' }} way={null as never} />);
  fireEvent.click(screen.getByRole('button', { name: /play the video note/i }));
  pause.mockClear();
  act(() => quietNow());
  expect(pause).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /play the video note/i })).toBeTruthy();
});
