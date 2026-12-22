import { expect, it } from 'vitest';
import { channelCode } from '@/lib/channels';

it('finds the code in a link to a channel, and only there', () => {
  const code = '0029VaAAAAAAAAAAAAAA';
  for (const link of [`https://whatsapp.com/channel/${code}`, ` www.whatsapp.com/channel/${code}/123?x=1 `]) expect(channelCode(link)).toBe(code);
  for (const text of ['', code, `https://chat.whatsapp.com/${code}`, `https://whatsapp.com.evil.example/channel/${code}`, `see https://whatsapp.com/channel/${code}`]) expect(channelCode(text)).toBeNull();
});
