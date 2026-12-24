import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveAs } from '@/lib/download';
import { useLannerStore } from '@/store/useLannerStore';
import { MockEngine } from '@/transport/mockEngine';
import { WsTransport } from '@/transport/wsTransport';

vi.mock('@/lib/download', () => ({ saveAs: vi.fn(), downloadText: vi.fn() }));

describe('saving a file', () => {
  const url = '/api/file?accountId=a&messageId=m';
  let answer: Response;

  beforeEach(async () => {
    const engine = new MockEngine();
    await useLannerStore.getState().initialize(engine);
    vi.mocked(saveAs).mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => answer));
    engine.prepareFile = (input?: { url: string }) => new WsTransport({ baseUrl: '' }).prepareFile(input!);
    useLannerStore.setState({ savingFiles: [], notice: null, uploads: {} });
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

  it('forgets how far it had come, before and after', async () => {
    answer = new Response('bytes');
    useLannerStore.setState({ uploads: { m: 99, other: 5 } });
    const going = useLannerStore.getState().saveFile(url, 'a.pdf');
    expect(useLannerStore.getState().uploads).toEqual({ other: 5 });
    useLannerStore.setState({ uploads: { m: 40, other: 5 } });
    await going;
    expect(useLannerStore.getState().uploads).toEqual({ other: 5 });
  });

  it('says why when the phone has no such file any more', async () => {
    answer = new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'this file is no longer on your phone' } }), { status: 404 });
    await useLannerStore.getState().saveFile(url, 'a.pdf');
    expect(saveAs).not.toHaveBeenCalled();
    expect(useLannerStore.getState().notice?.text).toBe('This file is no longer on your phone');
    expect(useLannerStore.getState().savingFiles).toEqual([]);
  });
});
