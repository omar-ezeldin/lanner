import { expect, it } from 'vitest';
import { audioType, soundIn } from '@/lib/audio';
import type { MessageRecord } from '@/transport';

it('knows a sound by its type, or by its name when nobody said', () => {
  expect(audioType('audio/mpeg', 'a.mp3')).toBe('audio/mpeg');
  expect(audioType('audio/x-m4a', 'a.m4a')).toBe('audio/mp4');
  expect(audioType('', 'a.WAV')).toBe('audio/wav');
  expect(audioType('application/octet-stream', 'أغنية.ogg')).toBe('audio/ogg');
  expect(audioType('audio/ogg; codecs=opus', undefined)).toBe('audio/ogg');
  for (const [type, name] of [['application/pdf', 'a.pdf'], ['video/mp4', 'a.mp4'], ['text/html', 'a.mp3'], ['audio/x-ms-wma', 'a.wma'], [undefined, undefined]] as const)
    expect(audioType(type, name)).toBeNull();
});

it('plays a sound that came as a file, and nothing else', () => {
  const file = (over: object) => soundIn({ media: { mediaId: 'f', kind: 'document', mimeType: 'audio/mpeg', fileName: 'a.mp3', fullUrl: '/a', sizeBytes: 1, ...over } } as MessageRecord);
  expect(file({})).toMatchObject({ url: '/a', durationMs: 0, listened: true });
  expect(file({ kind: 'audio', durationMs: 2400 })?.durationMs).toBe(2400);
  expect(file({ mimeType: 'application/pdf', fileName: 'a.pdf' })).toBeUndefined();
  expect(file({ fullUrl: undefined })).toBeUndefined();
  expect(soundIn({ deleted: 'everyone', media: { mimeType: 'audio/mpeg', kind: 'audio', fullUrl: '/a' } } as unknown as MessageRecord)).toBeUndefined();
});
