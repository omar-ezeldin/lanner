import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTransport, WsTransport } from './index';
import { LannerTransportError, type TransportEvent } from './types';

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  closed = false;

  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  simulateOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  simulateMessage(data: unknown): void {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    this.onmessage?.(new MessageEvent('message', { data: payload }));
  }

  simulateClose(code = 1006): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.(new CloseEvent('close', { code }));
  }

  simulateError(): void {
    this.onerror?.(new Event('error'));
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }
}

function jsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('createTransport', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults to MockEngine and switches to WsTransport via option or VITE_TRANSPORT_MODE', () => {
    const defaultTransport = createTransport();
    expect(defaultTransport).not.toBeInstanceOf(WsTransport);
    defaultTransport.destroy();

    const explicitWs = createTransport({ mode: 'ws', baseUrl: 'http://127.0.0.1:8787' });
    expect(explicitWs).toBeInstanceOf(WsTransport);
    explicitWs.destroy();

    vi.stubEnv('VITE_TRANSPORT_MODE', 'ws');
    const envWs = createTransport();
    expect(envWs).toBeInstanceOf(WsTransport);
    envWs.destroy();

    const overrideMock = createTransport({ mode: 'mock' });
    expect(overrideMock).not.toBeInstanceOf(WsTransport);
    overrideMock.destroy();
  });
});

describe('WsTransport', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  const transports: WsTransport[] = [];

  function makeTransport(options?: ConstructorParameters<typeof WsTransport>[0]): WsTransport {
    const t = new WsTransport(options);
    transports.push(t);
    return t;
  }

  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    while (transports.length > 0) {
      transports.pop()?.destroy();
    }
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('maps every Transport RPC to the expected HTTP method, path, query, body, and Bearer header', async () => {
    const transport = makeTransport({
      baseUrl: 'http://127.0.0.1:9999///',
      authToken: 'secret-token-123',
    });

    const recorded: Array<{ url: string; method: string; auth: string | null; body?: unknown }> =
      [];

    fetchMock.mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      recorded.push({
        url: String(input),
        method: init?.method ?? 'GET',
        auth: headers.get('Authorization'),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });

      if (String(input).includes('/read') || String(input).includes('/draft') || String(input).includes('/presence')) {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ ok: true });
    });

    await transport.getBootstrapSnapshot();
    await transport.listAccounts();
    await transport.listChats({ accountId: 'acc-1', filter: 'unread', cursor: 'c1', limit: 0 });
    await transport.getChat({ accountId: 'acc-1', chatId: '123@s.whatsapp.net' });
    await transport.togglePin({ accountId: 'acc-1', chatId: 'c1', pinned: true });
    await transport.toggleArchive({ accountId: 'acc-1', chatId: 'c1', archived: false });
    await transport.toggleMute({ accountId: 'acc-1', chatId: 'c1', muted: true, mutedUntil: null });
    await transport.markRead({ accountId: 'acc-1', chatId: 'c1', upToMessageId: 'm1' });
    await transport.saveDraft({ accountId: 'acc-1', chatId: 'c1', text: 'hello' });
    await transport.sendPresence({ accountId: 'acc-1', chatId: 'c1', state: 'composing' });
    await transport.listMessages({
      accountId: 'acc-1',
      chatId: 'c1',
      beforeCursor: 'b1',
      afterCursor: 'a1',
      limit: 50,
    });
    await transport.sendMessage({ accountId: 'acc-1', chatId: 'c1', body: 'hi' });
    await transport.editMessage({ accountId: 'acc-1', chatId: 'c1', messageId: 'm1', text: 'yo' });
    await transport.deleteMessage({
      accountId: 'acc-1',
      chatId: 'c1',
      messageId: 'm1',
      scope: 'everyone',
    });
    await transport.toggleReaction({
      accountId: 'acc-1',
      chatId: 'c1',
      messageId: 'm1',
      emoji: '👍',
    });
    await transport.starMessage({ accountId: 'acc-1', chatId: 'c1', messageId: 'm1', starred: true });
    await transport.votePoll({
      accountId: 'acc-1',
      chatId: 'c1',
      messageId: 'm1',
      optionId: 'opt-1',
    });
    await transport.searchMessages({
      accountId: 'acc-1',
      query: 'lanner',
      chatId: 'c1',
      kind: 'text',
      limit: 20,
    });
    await transport.listMedia({ accountId: 'acc-1', chatId: 'c1', category: 'documents' });
    await transport.listBackups({ accountId: 'acc-1' });
    await transport.createBackup({ accountId: 'acc-1', encrypted: true, includesMedia: false });
    await transport.exportChat({ accountId: 'acc-1', chatId: 'c1', format: 'json' });
    await transport.getUpdateState();
    await transport.checkForUpdates({ includeCanary: true });
    await transport.downloadUpdate({ version: '0.2.0' });
    await transport.applyUpdate();

    expect(recorded.every((r) => r.auth === 'Bearer secret-token-123')).toBe(true);

    expect(recorded.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET http://127.0.0.1:9999/api/bootstrap',
      'GET http://127.0.0.1:9999/api/accounts',
      'GET http://127.0.0.1:9999/api/chats?accountId=acc-1&filter=unread&cursor=c1&limit=0',
      'GET http://127.0.0.1:9999/api/chats/detail?accountId=acc-1&chatId=123%40s.whatsapp.net',
      'POST http://127.0.0.1:9999/api/chats/pin',
      'POST http://127.0.0.1:9999/api/chats/archive',
      'POST http://127.0.0.1:9999/api/chats/mute',
      'POST http://127.0.0.1:9999/api/chats/read',
      'POST http://127.0.0.1:9999/api/chats/draft',
      'POST http://127.0.0.1:9999/api/chats/presence',
      'GET http://127.0.0.1:9999/api/messages?accountId=acc-1&chatId=c1&beforeCursor=b1&afterCursor=a1&limit=50',
      'POST http://127.0.0.1:9999/api/messages',
      'PATCH http://127.0.0.1:9999/api/messages',
      'DELETE http://127.0.0.1:9999/api/messages',
      'POST http://127.0.0.1:9999/api/messages/reaction',
      'POST http://127.0.0.1:9999/api/messages/star',
      'POST http://127.0.0.1:9999/api/messages/poll/vote',
      'GET http://127.0.0.1:9999/api/search?accountId=acc-1&query=lanner&chatId=c1&kind=text&limit=20',
      'GET http://127.0.0.1:9999/api/media?accountId=acc-1&chatId=c1&category=documents',
      'GET http://127.0.0.1:9999/api/backups?accountId=acc-1',
      'POST http://127.0.0.1:9999/api/backups',
      'POST http://127.0.0.1:9999/api/chats/export',
      'GET http://127.0.0.1:9999/api/updater',
      'POST http://127.0.0.1:9999/api/updater/check',
      'POST http://127.0.0.1:9999/api/updater/download',
      'POST http://127.0.0.1:9999/api/updater/apply',
    ]);

    const presenceCall = recorded.find((r) => r.url.endsWith('/api/chats/presence'));
    expect(presenceCall?.body).toEqual({
      accountId: 'acc-1',
      chatId: 'c1',
      state: 'composing',
    });
  });

  it('omits Authorization header when authToken is absent and derives wss:// from https:// baseUrl', async () => {
    const transport = makeTransport({ baseUrl: 'https://bridge.local:8443' });
    fetchMock.mockResolvedValueOnce(jsonResponse([]));

    await transport.listAccounts();
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.has('Authorization')).toBe(false);

    const connectPromise = transport.connect();
    expect(FakeWebSocket.instances[0]?.url).toBe('wss://bridge.local:8443/ws');
    FakeWebSocket.instances[0]?.simulateOpen();
    await connectPromise;
  });

  it('maps HTTP statuses, structured errors, network errors, invalid JSON, and timeouts to LannerTransportError', async () => {
    const transport = makeTransport({ requestTimeoutMs: 50 });

    const statusCases: Array<[number, string, boolean]> = [
      [400, 'VALIDATION', false],
      [401, 'UNAUTHORIZED', false],
      [404, 'NOT_FOUND', false],
      [408, 'TIMEOUT', true],
      [409, 'CONFLICT', false],
      [429, 'RATE_LIMITED', true],
      [502, 'DISCONNECTED', true],
      [503, 'DISCONNECTED', true],
      [500, 'INTERNAL', true],
    ];

    for (const [status, expectedCode, expectedRetryable] of statusCases) {
      fetchMock.mockResolvedValueOnce(new Response('', { status, statusText: `Err ${status}` }));
      await expect(transport.listAccounts()).rejects.toMatchObject({
        name: 'LannerTransportError',
        code: expectedCode,
        retryable: expectedRetryable,
      });
    }

    // Structured error body overrides HTTP status fallback
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: 'NOT_FOUND',
            message: 'Chat missing on backend',
            retryable: false,
            details: { chatId: 'chat-x' },
          },
        },
        500,
      ),
    );
    await expect(transport.getChat({ accountId: 'acc-1', chatId: 'chat-x' })).rejects.toMatchObject({
      name: 'LannerTransportError',
      code: 'NOT_FOUND',
      message: 'Chat missing on backend',
      retryable: false,
      details: { chatId: 'chat-x' },
    });

    // Network failure
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(transport.listAccounts()).rejects.toMatchObject({
      name: 'LannerTransportError',
      code: 'DISCONNECTED',
      retryable: true,
    });

    // Invalid JSON on 200 response
    fetchMock.mockResolvedValueOnce(new Response('{not-json', { status: 200 }));
    await expect(transport.listAccounts()).rejects.toMatchObject({
      name: 'LannerTransportError',
      code: 'INTERNAL',
      retryable: false,
    });

    // Timeout via AbortController
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });

    const slowPromise = transport.listAccounts();
    const expectation = expect(slowPromise).rejects.toMatchObject({
      name: 'LannerTransportError',
      code: 'TIMEOUT',
      retryable: true,
    });
    await vi.advanceTimersByTimeAsync(60);
    await expectation;
  });

  it('waits for a status as long as it takes: tried again, it would be posted twice', async () => {
    const transport = makeTransport({ requestTimeoutMs: 50 });
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    let answer: (r: Response) => void = () => {};
    fetchMock.mockImplementationOnce((_url, init) => {
      signal = init?.signal;
      return new Promise<Response>((resolve) => {
        answer = resolve;
      });
    });
    const posting = transport.postStatus({ accountId: 'a', body: 'hello' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(signal?.aborted).toBe(false);
    answer(new Response(null, { status: 204 }));
    await posting;
  });

  it('waits for a backup and an export as long as they take', async () => {
    const transport = makeTransport({ requestTimeoutMs: 50 });
    vi.useFakeTimers();
    const signals: Array<AbortSignal | null | undefined> = [];
    fetchMock.mockImplementation((_url, init) => {
      signals.push(init?.signal);
      return new Promise<Response>(() => {});
    });
    void transport.createBackup({ accountId: 'a' }).catch(() => {});
    void transport.exportChat({ accountId: 'a', chatId: 'c', format: 'html' }).catch(() => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(signals.map((s) => s?.aborted)).toEqual([false, false]);
  });

  it('dispatches valid WebSocket TransportEvents to subscribers and ignores malformed frames', async () => {
    const transport = makeTransport({
      wsUrl: 'ws://127.0.0.1:8787/ws',
      authToken: 'tok/123',
    });

    const receivedA: TransportEvent[] = [];
    const receivedB: TransportEvent[] = [];
    const unsubA = transport.subscribe((e) => {
      receivedA.push(e);
      if (receivedA.length === 1) {
        unsubA();
      }
    });
    transport.subscribe((e) => receivedB.push(e));

    const connectP1 = transport.connect();
    const connectP2 = transport.connect();
    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws = FakeWebSocket.instances[0]!;
    expect(ws.url).toBe('ws://127.0.0.1:8787/ws?token=tok%2F123');

    ws.simulateOpen();
    await Promise.all([connectP1, connectP2]);

    // Second connect while already open is a no-op
    await transport.connect();
    expect(FakeWebSocket.instances).toHaveLength(1);

    // Malformed payloads are ignored safely
    ws.simulateMessage('not json');
    ws.simulateMessage({ hello: 'world' });
    ws.simulateMessage({ type: 'typing.changed', seq: 'bad', emittedAt: '2026-12-20T00:00:00Z' });
    expect(receivedA).toHaveLength(0);
    expect(receivedB).toHaveLength(0);

    const evt1: TransportEvent = {
      seq: 1,
      emittedAt: '2026-12-20T21:00:00.000Z',
      type: 'typing.changed',
      accountId: 'acc-1',
      chatId: 'chat-1',
      state: 'typing',
    };
    const evt2: TransportEvent = {
      seq: 2,
      emittedAt: '2026-12-20T21:00:01.000Z',
      type: 'message.status',
      accountId: 'acc-1',
      chatId: 'chat-1',
      messageId: 'msg-1',
      status: 'read',
    };

    ws.simulateMessage(evt1);
    ws.simulateMessage(evt2);

    expect(receivedA).toEqual([evt1]);
    expect(receivedB).toEqual([evt1, evt2]);
  });

  it('reconnects with exponential backoff (500ms -> 1s -> 2s -> 4s -> 8s -> max 10s) and resets after open', async () => {
    vi.useFakeTimers();
    const transport = makeTransport({ wsUrl: 'ws://127.0.0.1:8787/ws' });

    const connectPromise = transport.connect();
    FakeWebSocket.instances[0]!.simulateOpen();
    await connectPromise;

    const expectedDelays = [500, 1000, 2000, 4000, 8000, 10000, 10000];
    let currentIndex = 0;

    for (const delay of expectedDelays) {
      FakeWebSocket.instances[currentIndex]!.simulateClose();
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(FakeWebSocket.instances).toHaveLength(currentIndex + 1);

      await vi.advanceTimersByTimeAsync(1);
      expect(FakeWebSocket.instances).toHaveLength(currentIndex + 2);
      currentIndex += 1;
    }

    // Successful reconnect resets the backoff counter back to 500ms
    FakeWebSocket.instances[currentIndex]!.simulateOpen();
    FakeWebSocket.instances[currentIndex]!.simulateClose();
    await vi.advanceTimersByTimeAsync(499);
    expect(FakeWebSocket.instances).toHaveLength(currentIndex + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.instances).toHaveLength(currentIndex + 2);

    // disconnect() cancels reconnect and allows connecting again later
    FakeWebSocket.instances[currentIndex + 1]!.simulateOpen();
    await transport.disconnect();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(FakeWebSocket.instances).toHaveLength(currentIndex + 2);

    const reconnectAfterDisconnect = transport.connect();
    expect(FakeWebSocket.instances).toHaveLength(currentIndex + 3);
    FakeWebSocket.instances[currentIndex + 2]!.simulateOpen();
    await reconnectAfterDisconnect;
  });

  it('destroys cleanly: closes socket, cancels reconnect timers, aborts in-flight requests, and rejects further calls', async () => {
    vi.useFakeTimers();
    const transport = makeTransport({
      baseUrl: 'http://127.0.0.1:8787',
      wsUrl: 'ws://127.0.0.1:8787/ws',
    });

    const events: TransportEvent[] = [];
    transport.subscribe((e) => events.push(e));

    const connectPromise = transport.connect();
    const firstSocket = FakeWebSocket.instances[0]!;
    firstSocket.simulateOpen();
    await connectPromise;

    // Trigger pending reconnect timer
    firstSocket.simulateClose();
    expect(FakeWebSocket.instances).toHaveLength(1);

    // Start an in-flight HTTP request
    let aborted = false;
    fetchMock.mockImplementationOnce((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const inFlightPromise = transport.listAccounts();
    transport.destroy();

    expect(aborted).toBe(true);
    await expect(inFlightPromise).rejects.toBeInstanceOf(LannerTransportError);
    await expect(inFlightPromise).rejects.toMatchObject({
      code: 'DISCONNECTED',
      retryable: false,
    });

    // Advancing timers must not open a new WebSocket
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);

    // Further calls reject cleanly
    await expect(transport.connect()).rejects.toMatchObject({ code: 'DISCONNECTED' });
    await expect(transport.sendPresence({ accountId: 'acc-1', chatId: 'c1', state: 'paused' })).rejects.toMatchObject({
      code: 'DISCONNECTED',
    });
    expect(events).toHaveLength(0);
  });

  it('rejects pending connect() handshake cleanly when destroy() is called mid-connect', async () => {
    const transport = makeTransport({ wsUrl: 'ws://127.0.0.1:8787/ws' });
    const connectPromise = transport.connect();
    const ws = FakeWebSocket.instances[0]!;

    transport.destroy();

    expect(ws.closed).toBe(true);
    await expect(connectPromise).rejects.toMatchObject({
      name: 'LannerTransportError',
      code: 'DISCONNECTED',
    });
  });
});
