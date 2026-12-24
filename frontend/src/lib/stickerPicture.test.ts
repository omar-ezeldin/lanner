import { expect, it } from 'vitest';
import { stickerPicture } from './stickerPicture';

it('asks again only for what the engine keeps', () => {
  expect(stickerPicture('/api/file?accountId=a&messageId=b')).toBe('/api/file?accountId=a&messageId=b&mended=1');
  expect(stickerPicture('data:image/webp;base64,AA')).toBe('data:image/webp;base64,AA');
  expect(stickerPicture(undefined)).toBeUndefined();
});
