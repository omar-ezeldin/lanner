import { afterEach, expect, it, vi } from 'vitest';
import { answerFromNotice } from './notice';

afterEach(() => vi.unstubAllGlobals());

const chat = { accountId: 'a', chatId: 'c' };

it('says an answer is sent when only marking the chat as read fails', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (path: string) => {
    asked.push(path);
    return new Response('{}', { status: path.endsWith('read') ? 500 : 200 });
  });
  await expect(answerFromNotice(chat, 'yes')).resolves.toBeUndefined();
  expect(asked).toEqual(['/api/messages', '/api/chats/read']);
});

it('says when the answer itself failed', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
  await expect(answerFromNotice(chat, 'yes')).rejects.toThrow();
});
