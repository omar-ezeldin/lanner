import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveAs } from '@/lib/download';
import { comingOf, comingWords, useLannerStore } from '@/store/useLannerStore';
import { MockEngine } from '@/transport/mockEngine';
import { WsTransport } from '@/transport/wsTransport';

vi.mock('@/lib/download', () => ({ saveAs: vi.fn(), downloadText: vi.fn() }));

describe('saving a file', () => {
  const url = '/api/file?accountId=a&messageId=m';
  let answer: Response;
  let engine: MockEngine;

  beforeEach(async () => {
    engine = new MockEngine();
    await useLannerStore.getState().initialize(engine);
    vi.mocked(saveAs).mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => answer));
    engine.prepareFile = (input?: { url: string }) => new WsTransport({ baseUrl: '' }).prepareFile(input!);
    useLannerStore.setState({ savingFiles: [], notice: null, uploads: {}, downloads: {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('fetches first, saves once, and shows it is on its way', async () => {
    answer = new Response('bytes');
    const first = useLannerStore.getState().saveFile(url, 'a.pdf');
    expect(useLannerStore.getState().savingFiles).toEqual([url]);
    const second = useLannerStore.getState().saveFile(url, 'a.pdf');
    await Promise.all([first, second]);
    expect(saveAs).toHaveBeenCalledExactlyOnceWith(url, 'a.pdf');
    expect(useLannerStore.getState().savingFiles).toEqual([]);
  });

  it('knows how far each file that comes in is, whoever asked for it', () => {
    const { activeAccountId: accountId } = useLannerStore.getState();
    const emit = (e: object) => (engine as unknown as { emit: (e: object) => void }).emit({ type: 'message.progress', chatId: 'c', messageId: 'm', incoming: true, ...e });
    const at = () => comingOf(useLannerStore.getState(), 'm');
    expect(at()).toBeUndefined();
    emit({ accountId, progress: 40 });
    expect(at()).toBe(40);
    expect(comingWords(useLannerStore.getState(), 'm')).toBe(', 40%');
    // The same group in another account
    emit({ accountId: 'other', progress: 7 });
    expect(at()).toBe(40);
    emit({ accountId, progress: 0, error: 'no' });
    expect(at()).toBeNull();
    emit({ accountId, progress: 100 });
    expect(at()).toBe(100);
    expect(comingWords(useLannerStore.getState(), 'm')).toBe('');
    expect(useLannerStore.getState().uploads).toEqual({});
  });

  it('says why when the phone has no such file any more', async () => {
    answer = new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'this file is no longer on your phone' } }), { status: 404 });
    await useLannerStore.getState().saveFile(url, 'a.pdf');
    expect(saveAs).not.toHaveBeenCalled();
    expect(useLannerStore.getState().notice?.text).toBe('This file is no longer on your phone');
    expect(useLannerStore.getState().savingFiles).toEqual([]);
  });
});
