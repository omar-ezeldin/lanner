import {
  LannerTransportError,
  type AccountId,
  type AccountSummary,
  type BackupInfo,
  type BootstrapSnapshot,
  type ChatDetails,
  type ClipChoice,
  type StickerInfo,
  type ChatChange,
  type Call,
  type MessageInfo,
  type GifPage,
  type Contact,
  type Person,
  type ChatFilter,
  type LinkState,
  type ChatId,
  type ChatSummary,
  type ExportResult,
  type MediaItem,
  type MessageId,
  type MessageKind,
  type Mention,
  type MessageRecord,
  type OutboundPresenceState,
  type SearchHit,
  type SendMessageInput,
  type Transport,
  type TransportError,
  type TransportErrorCode,
  type TransportEvent,
  type Unsubscribe,
  type UpdateInfo,
  type UpdateState,
  type StatusPerson,
  type Channel,
  type ChannelPost,
  type GroupChange,
  type GroupInvite,
  type GroupResult,
  type ProfileChange,
  type MediaAttachment,
  LinkPreview,
} from './types';
import { saveGifKey, savedGifKey, searchGiphy } from './giphy';
import { smallJpeg } from '@/lib/picture';

export interface WsTransportOptions {
  baseUrl?: string;
  wsUrl?: string;
  authToken?: string;
  requestTimeoutMs?: number;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  /** Where files are handed over, when not beside the other requests. */
  uploadUrl?: string;
}

const DEFAULT_BASE_URL = 'http://127.0.0.1:8787';
const DEFAULT_WS_URL = 'ws://127.0.0.1:8787/ws';
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_RECONNECT_BASE_DELAY_MS = 500;
const DEFAULT_RECONNECT_MAX_DELAY_MS = 10_000;
const WS_OPEN_STATE = 1;

const VALID_ERROR_CODES = new Set<TransportErrorCode>([
  'NOT_FOUND',
  'UNAUTHORIZED',
  'DISCONNECTED',
  'RATE_LIMITED',
  'VALIDATION',
  'STORAGE',
  'CRYPTO',
  'CONFLICT',
  'TIMEOUT',
  'INTERNAL',
]);

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

type InFlightEntry = {
  controller: AbortController;
  abortedBy: 'none' | 'timeout' | 'destroy';
};

function readEnv(key: string): string | undefined {
  const env = import.meta.env as Record<string, string | boolean | undefined> | undefined;
  const value = env?.[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function deriveWsUrl(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = '/ws';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return DEFAULT_WS_URL;
  }
}

function appendTokenToWsUrl(wsUrl: string, token?: string): string {
  if (!token) {
    return wsUrl;
  }
  try {
    const url = new URL(wsUrl);
    url.searchParams.set('token', token);
    return url.toString();
  } catch {
    const sep = wsUrl.includes('?') ? '&' : '?';
    return `${wsUrl}${sep}token=${encodeURIComponent(token)}`;
  }
}

function statusToErrorCode(status: number): { code: TransportErrorCode; retryable: boolean } {
  switch (status) {
    case 400:
    case 422:
      return { code: 'VALIDATION', retryable: false };
    case 401:
    case 403:
      return { code: 'UNAUTHORIZED', retryable: false };
    case 404:
      return { code: 'NOT_FOUND', retryable: false };
    case 408:
    case 504:
      return { code: 'TIMEOUT', retryable: true };
    case 409:
      return { code: 'CONFLICT', retryable: false };
    case 429:
      return { code: 'RATE_LIMITED', retryable: true };
    case 502:
    case 503:
      return { code: 'DISCONNECTED', retryable: true };
    default:
      return { code: 'INTERNAL', retryable: status >= 500 };
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidErrorCode(value: unknown): value is TransportErrorCode {
  return typeof value === 'string' && VALID_ERROR_CODES.has(value as TransportErrorCode);
}

async function parseErrorResponse(response: Response): Promise<LannerTransportError> {
  const fallback = statusToErrorCode(response.status);
  let rawText = '';

  try {
    rawText = await response.text();
  } catch {
    rawText = '';
  }

  if (rawText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (isPlainObject(parsed)) {
        const candidate = isPlainObject(parsed.error) ? parsed.error : parsed;
        const code = isValidErrorCode(candidate.code) ? candidate.code : fallback.code;
        const message =
          typeof candidate.message === 'string' && candidate.message.trim().length > 0
            ? candidate.message
            : typeof parsed.error === 'string' && parsed.error.trim().length > 0
              ? parsed.error
              : response.statusText || `HTTP ${response.status}`;
        const retryable =
          typeof candidate.retryable === 'boolean' ? candidate.retryable : fallback.retryable;
        const details = isPlainObject(candidate.details) ? candidate.details : undefined;

        const errorShape: TransportError = {
          code,
          message,
          retryable,
          ...(details ? { details } : {}),
        };
        return new LannerTransportError(errorShape);
      }
    } catch {
      return new LannerTransportError({
        code: fallback.code,
        message: rawText.trim(),
        retryable: fallback.retryable,
      });
    }
  }

  return new LannerTransportError({
    code: fallback.code,
    message: response.statusText || `HTTP ${response.status}`,
    retryable: fallback.retryable,
  });
}

function isTransportEvent(value: unknown): value is TransportEvent {
  if (!isPlainObject(value)) {
    return false;
  }
  return (
    typeof value.type === 'string' &&
    typeof value.seq === 'number' &&
    Number.isFinite(value.seq) &&
    typeof value.emittedAt === 'string'
  );
}

/**
 * Local HTTP + WebSocket `Transport` implementation targeting the Phase 2 Go daemon (`lannerd`).
 */
export class WsTransport implements Transport {
  private readonly baseUrl: string;
  private readonly wsUrl: string;
  private readonly authToken?: string;
  private readonly uploadUrl: string;
  private readonly requestTimeoutMs: number;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;

  private readonly listeners = new Set<(event: TransportEvent) => void>();
  private readonly inFlight = new Set<InFlightEntry>();

  private socket: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private rejectPendingConnect: ((error: LannerTransportError) => void) | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private shouldReconnect = false;
  private destroyed = false;
  private wasOpen = false;

  constructor(options: WsTransportOptions = {}) {
    const rawBaseUrl = options.baseUrl ?? readEnv('VITE_API_URL') ?? DEFAULT_BASE_URL;
    this.baseUrl = normalizeBaseUrl(rawBaseUrl);

    const rawWsUrl = options.wsUrl ?? readEnv('VITE_WS_URL');
    this.wsUrl = rawWsUrl
      ? rawWsUrl.trim()
      : options.baseUrl || readEnv('VITE_API_URL')
        ? deriveWsUrl(this.baseUrl)
        : DEFAULT_WS_URL;

    const rawToken = options.authToken ?? readEnv('VITE_API_TOKEN');
    this.authToken = rawToken && rawToken.trim().length > 0 ? rawToken.trim() : undefined;

    this.uploadUrl = options.uploadUrl ?? `${this.baseUrl}/api/uploads`;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? DEFAULT_RECONNECT_BASE_DELAY_MS;
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? DEFAULT_RECONNECT_MAX_DELAY_MS;
  }

  private assertAlive(): void {
    if (this.destroyed) {
      throw new LannerTransportError({
        code: 'DISCONNECTED',
        message: 'WsTransport destroyed',
        retryable: false,
      });
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocket(): void {
    const current = this.socket;
    this.socket = null;
    if (!current) {
      return;
    }
    current.onopen = null;
    current.onmessage = null;
    current.onerror = null;
    current.onclose = null;
    try {
      current.close();
    } catch {
      // Ignore close errors during teardown
    }
  }

  private emit(event: TransportEvent): void {
    if (this.destroyed) {
      return;
    }
    for (const listener of Array.from(this.listeners)) {
      listener(event);
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect || this.destroyed || this.reconnectTimer !== null) {
      return;
    }
    const delay = Math.min(
      this.reconnectMaxDelayMs,
      this.reconnectBaseDelayMs * 2 ** this.reconnectAttempt,
    );
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shouldReconnect || this.destroyed) {
        return;
      }
      this.openSocket(false).catch(() => {
        // Reconnect failures reschedule via the close handler
      });
    }, delay);
  }

  private openSocket(rejectOnInitialError: boolean): Promise<void> {
    if (this.destroyed) {
      return Promise.reject(
        new LannerTransportError({
          code: 'DISCONNECTED',
          message: 'WsTransport destroyed',
          retryable: false,
        }),
      );
    }

    const openState =
      typeof WebSocket !== 'undefined' && typeof WebSocket.OPEN === 'number'
        ? WebSocket.OPEN
        : WS_OPEN_STATE;

    if (this.socket && this.socket.readyState === openState) {
      return Promise.resolve();
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.clearReconnectTimer();
    this.closeSocket();

    const url = appendTokenToWsUrl(this.wsUrl, this.authToken);

    const promise = new Promise<void>((resolve, reject) => {
      let settled = false;
      let socket: WebSocket;

      const settleResolve = () => {
        if (settled) return;
        settled = true;
        this.connectPromise = null;
        this.rejectPendingConnect = null;
        resolve();
      };

      const settleReject = (err: LannerTransportError) => {
        if (settled) return;
        settled = true;
        this.connectPromise = null;
        this.rejectPendingConnect = null;
        reject(err);
      };

      this.rejectPendingConnect = settleReject;

      try {
        socket = new WebSocket(url);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to open WebSocket';
        if (rejectOnInitialError) {
          settleReject(
            new LannerTransportError({
              code: 'DISCONNECTED',
              message,
              retryable: true,
            }),
          );
        } else {
          settleResolve();
        }
        this.scheduleReconnect();
        return;
      }

      this.socket = socket;

      socket.onopen = () => {
        if (this.socket !== socket || this.destroyed) {
          return;
        }
        this.reconnectAttempt = 0;
        settleResolve();
        // Whatever happened while it was closed was missed
        if (this.wasOpen) this.emit({ seq: 0, emittedAt: new Date().toISOString(), type: 'chats.changed' });
        this.wasOpen = true;
      };

      socket.onmessage = (msgEvent: MessageEvent) => {
        if (this.socket !== socket || this.destroyed) {
          return;
        }
        if (typeof msgEvent.data !== 'string') {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(msgEvent.data);
        } catch {
          return;
        }
        if (isTransportEvent(parsed)) {
          this.emit(parsed);
        }
      };

      socket.onerror = () => {
        // Browsers emit `close` immediately after `error`; defer reconnect/rejection cleanup there.
      };

      socket.onclose = () => {
        if (this.socket !== socket) {
          return;
        }
        this.socket = null;
        const wasSettled = settled;
        if (!wasSettled) {
          if (rejectOnInitialError) {
            settleReject(
              new LannerTransportError({
                code: 'DISCONNECTED',
                message: 'WebSocket connection closed before opening',
                retryable: true,
              }),
            );
          } else {
            settleResolve();
          }
        }
        this.scheduleReconnect();
      };
    });

    this.connectPromise = promise;
    return promise;
  }

  private buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): string {
    const full = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    if (!query) {
      return full;
    }
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        params.set(key, String(value));
      }
    }
    const qs = params.toString();
    return qs.length > 0 ? `${full}?${qs}` : full;
  }

  private async request<T>(
    method: HttpMethod,
    path: string,
    options: {
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
      expectVoid?: boolean;
      /** The engine ends it by itself. Giving up here would call something failed that still goes through. */
      slow?: boolean;
    } = {},
  ): Promise<T> {
    this.assertAlive();

    const url = this.buildUrl(path, options.query);
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }

    let encodedBody: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      encodedBody = JSON.stringify(options.body);
    }

    const entry: InFlightEntry = {
      controller: new AbortController(),
      abortedBy: 'none',
    };
    this.inFlight.add(entry);

    const timeoutId =
      this.requestTimeoutMs > 0 && !options.slow
        ? setTimeout(() => {
            entry.abortedBy = 'timeout';
            entry.controller.abort();
          }, this.requestTimeoutMs)
        : null;

    try {
      const response = await fetch(url, {
        method,
        headers,
        body: encodedBody,
        signal: entry.controller.signal,
      });

      if (!response.ok) {
        throw await parseErrorResponse(response);
      }

      if (options.expectVoid || response.status === 204) {
        return undefined as T;
      }

      const text = await response.text();
      if (text.trim().length === 0) {
        return undefined as T;
      }

      try {
        return JSON.parse(text) as T;
      } catch {
        throw new LannerTransportError({
          code: 'INTERNAL',
          message: 'Invalid JSON response from server',
          retryable: false,
        });
      }
    } catch (err) {
      if (err instanceof LannerTransportError) {
        throw err;
      }

      if (entry.abortedBy === 'destroy' || this.destroyed) {
        throw new LannerTransportError({
          code: 'DISCONNECTED',
          message: 'WsTransport destroyed',
          retryable: false,
        });
      }

      if (entry.abortedBy === 'timeout') {
        throw new LannerTransportError({
          code: 'TIMEOUT',
          message: `Request timed out after ${this.requestTimeoutMs}ms`,
          retryable: true,
        });
      }

      const message = err instanceof Error ? err.message : 'Network request failed';
      throw new LannerTransportError({
        code: 'DISCONNECTED',
        message: message || 'Network request failed',
        retryable: true,
      });
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      this.inFlight.delete(entry);
    }
  }

  // Lifecycle & Event Subscription
  async connect(): Promise<void> {
    this.assertAlive();
    this.shouldReconnect = true;
    await this.openSocket(true);
  }

  async disconnect(): Promise<void> {
    this.shouldReconnect = false;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();
    this.closeSocket();

    if (this.rejectPendingConnect) {
      this.rejectPendingConnect(
        new LannerTransportError({
          code: 'DISCONNECTED',
          message: 'WebSocket disconnected',
          retryable: false,
        }),
      );
    }
  }

  subscribe(listener: (event: TransportEvent) => void): Unsubscribe {
    if (this.destroyed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getBootstrapSnapshot(): Promise<BootstrapSnapshot> {
    return this.request<BootstrapSnapshot>('GET', '/api/bootstrap');
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    this.closeSocket();

    if (this.rejectPendingConnect) {
      this.rejectPendingConnect(
        new LannerTransportError({
          code: 'DISCONNECTED',
          message: 'WsTransport destroyed',
          retryable: false,
        }),
      );
    }

    for (const entry of Array.from(this.inFlight)) {
      entry.abortedBy = 'destroy';
      entry.controller.abort();
    }
    this.inFlight.clear();
    this.listeners.clear();
  }

  // Accounts
  listAccounts(): Promise<AccountSummary[]> {
    return this.request<AccountSummary[]>('GET', '/api/accounts');
  }

  startLink(input: { accountId?: AccountId; phoneNumber?: string }): Promise<LinkState> {
    return this.request<LinkState>('POST', '/api/link', { body: input });
  }

  cancelLink(): Promise<void> {
    return this.request<void>('DELETE', '/api/link', { expectVoid: true });
  }

  unlinkAccount(input: { accountId: AccountId }): Promise<void> {
    return this.request<void>('POST', '/api/accounts/unlink', { body: input, expectVoid: true });
  }

  reconnectAccount(input: { accountId: AccountId }): Promise<void> {
    return this.request<void>('POST', '/api/accounts/connect', { body: input, expectVoid: true });
  }

  async getQuiet(): Promise<boolean> {
    return (await this.request<{ on: boolean }>('GET', '/api/quiet')).on;
  }

  setQuiet(input: { on: boolean }): Promise<void> {
    return this.request<void>('POST', '/api/quiet', { body: input, expectVoid: true });
  }

  async getHidden(): Promise<boolean> {
    return (await this.request<{ on: boolean }>('GET', '/api/hidden')).on;
  }

  setHidden(input: { on: boolean }): Promise<void> {
    return this.request<void>('POST', '/api/hidden', { body: input, expectVoid: true });
  }

  // The program answers these itself (desktop.ts); an engine in a browser has none
  async getDesktopSettings(): Promise<null> {
    return null;
  }

  async setDesktopSettings(): Promise<void> {}

  async previewNotification(): Promise<void> {}

  setLooking(input: { on: boolean }): Promise<void> {
    return this.request<void>('POST', '/api/looking', { body: input, expectVoid: true });
  }

  // Chats
  /** All of them, unless a `limit` or a `cursor` asks for one page. */
  async listChats(input: {
    accountId: AccountId;
    filter?: ChatFilter;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: ChatSummary[]; nextCursor?: string }> {
    if (input.limit !== undefined || input.cursor !== undefined) return this.chatPage(input);
    const items: ChatSummary[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.chatPage({ ...input, cursor, limit: 500 });
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return { items };
  }

  private chatPage(input: {
    accountId: AccountId;
    filter?: ChatFilter;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: ChatSummary[]; nextCursor?: string }> {
    return this.request<{ items: ChatSummary[]; nextCursor?: string }>('GET', '/api/chats', {
      query: {
        accountId: input.accountId,
        filter: input.filter,
        cursor: input.cursor,
        limit: input.limit,
      },
    });
  }

  getChat(input: { accountId: AccountId; chatId: ChatId }): Promise<ChatDetails> {
    return this.request<ChatDetails>('GET', '/api/chats/detail', {
      query: {
        accountId: input.accountId,
        chatId: input.chatId,
      },
    });
  }

  listStickers(input: { accountId: AccountId }): Promise<ClipChoice[]> {
    return this.request<ClipChoice[]>('GET', '/api/stickers', { query: input });
  }

  getStickerInfo(input: { accountId: AccountId; id: string }): Promise<StickerInfo> {
    return this.request<StickerInfo>('GET', '/api/stickers/info', { query: input });
  }

  setStickerFavorite(input: { accountId: AccountId; id: string; on: boolean }): Promise<{ onPhone: boolean }> {
    return this.request('POST', '/api/stickers/favorite', { body: input });
  }

  searchGifs(input: { accountId: AccountId; query?: string; cursor?: string }): Promise<GifPage> {
    const key = savedGifKey();
    return key ? searchGiphy(key, input.query, input.cursor) : Promise.resolve({ items: [], needsKey: true });
  }

  async hasGifKey(): Promise<boolean> {
    return savedGifKey() !== null;
  }

  async setGifKey(input: { key: string | null }): Promise<void> {
    saveGifKey(input.key);
  }

  createGroup(input: { accountId: AccountId; group: GroupChange }): Promise<GroupResult> {
    return this.request<GroupResult>('POST', '/api/groups', { body: input, slow: true });
  }

  changeGroup(input: { accountId: AccountId; chatId: ChatId; change: GroupChange }): Promise<GroupResult> {
    return this.request<GroupResult>('POST', '/api/groups/change', { body: input });
  }

  groupLink(input: { accountId: AccountId; chatId: ChatId; reset?: boolean }): Promise<string> {
    return this.request<string>('POST', '/api/groups/link', { body: input });
  }

  lookAtInvite(input: { accountId: AccountId; link: string }): Promise<GroupInvite> {
    return this.request<GroupInvite>('POST', '/api/groups/invite', { body: input });
  }

  joinGroup(input: { accountId: AccountId; link: string }): Promise<GroupResult> {
    return this.request<GroupResult>('POST', '/api/groups/join', { body: input });
  }

  async setProfile(input: { accountId: AccountId; change: ProfileChange }): Promise<void> {
    await this.request('POST', '/api/profile', { body: input });
  }

  listChannels(input: { accountId: AccountId }): Promise<Channel[]> {
    return this.request<Channel[]>('GET', '/api/channels', { query: input });
  }

  listChannelPosts(input: { accountId: AccountId; channelId: string; before?: number }): Promise<ChannelPost[]> {
    return this.request<ChannelPost[]>('GET', '/api/channels/posts', { query: input });
  }

  async seeChannel(input: { accountId: AccountId; channelId: string; serverIds: number[] }): Promise<void> {
    await this.request('POST', '/api/channels/seen', { body: input });
  }

  lookAtChannel(input: { accountId: AccountId; link: string }): Promise<Channel> {
    return this.request<Channel>('POST', '/api/channels/look', { body: input });
  }

  async followChannel(input: { accountId: AccountId; channelId: string; on: boolean }): Promise<void> {
    await this.request('POST', '/api/channels/follow', { body: input });
  }

  async reactToPost(input: { accountId: AccountId; channelId: string; postId: string; serverId: number; emoji: string }): Promise<void> {
    await this.request('POST', '/api/channels/react', { body: input });
  }

  listStatuses(input: { accountId: AccountId }): Promise<StatusPerson[]> {
    return this.request<StatusPerson[]>('GET', '/api/statuses', { query: input });
  }

  async seeStatus(input: { accountId: AccountId; id: string }): Promise<void> {
    await this.request('POST', '/api/statuses/seen', { body: input });
  }

  async postStatus(input: { accountId: AccountId; body: string; background?: string; media?: MediaAttachment }): Promise<void> {
    const { media } = await this.handOver({ accountId: input.accountId, chatId: '', body: '', media: input.media });
    await this.request('POST', '/api/statuses', { body: { ...input, media }, slow: true });
  }

  async deleteStatus(input: { accountId: AccountId; id: string }): Promise<void> {
    await this.request('POST', '/api/statuses/delete', { body: input });
  }

  getPerson(input: { accountId: AccountId; id: string }): Promise<Person> {
    return this.request<Person>('GET', '/api/person', { query: input });
  }

  listContacts(input: { accountId: AccountId }): Promise<Contact[]> {
    return this.request<Contact[]>('GET', '/api/contacts', { query: input });
  }

  startChat(input: {
    accountId: AccountId;
    contactId?: string;
    phoneNumber?: string;
  }): Promise<ChatDetails> {
    return this.request<ChatDetails>('POST', '/api/chats/start', { body: input });
  }

  updateChat(input: { accountId: AccountId; chatId: ChatId; change: ChatChange }): Promise<ChatSummary> {
    return this.request<ChatSummary>('POST', '/api/chats/update', { body: input });
  }

  clearChat(input: { accountId: AccountId; chatId: ChatId }): Promise<void> {
    return this.request<void>('POST', '/api/chats/clear', { body: input, expectVoid: true });
  }

  deleteChat(input: { accountId: AccountId; chatId: ChatId }): Promise<void> {
    return this.request<void>('POST', '/api/chats/delete', { body: input, expectVoid: true });
  }

  leaveGroup(input: { accountId: AccountId; chatId: ChatId }): Promise<void> {
    return this.request<void>('POST', '/api/chats/leave', { body: input, expectVoid: true });
  }

  setMember(input: {
    accountId: AccountId;
    chatId: ChatId;
    memberId: string;
    role: 'admin' | 'member' | null;
  }): Promise<ChatDetails> {
    return this.request<ChatDetails>('POST', '/api/chats/member', { body: input });
  }

  pinMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    pinned: boolean;
  }): Promise<MessageRecord> {
    return this.request<MessageRecord>('POST', '/api/messages/pin', { body: input });
  }

  getMessageInfo(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
  }): Promise<MessageInfo> {
    return this.request<MessageInfo>('GET', '/api/messages/info', { query: input });
  }

  async prepareFile({ url }: { url: string }): Promise<void> {
    if (!url.startsWith('/api/file')) return;
    // No time limit: a long video takes as long as it takes. The engine answers when it has all of it.
    const answer = await fetch(url).catch(() => null);
    if (!answer) throw new LannerTransportError({ code: 'STORAGE', message: 'The file couldn’t be fetched. Try again.', retryable: true });
    if (!answer.ok) throw await parseErrorResponse(answer);
    await answer.body?.cancel();
  }

  startCall(input: { accountId: AccountId; chatId: ChatId; video: boolean }): Promise<Call> {
    return this.request<Call>('POST', '/api/calls', { body: input });
  }

  answerCall(input: { callId: string }): Promise<void> {
    return this.request<void>('POST', '/api/calls/answer', { body: input, expectVoid: true });
  }

  endCall(input: { callId: string }): Promise<void> {
    return this.request<void>('POST', '/api/calls/end', { body: input, expectVoid: true });
  }

  setCall(input: { callId: string; muted?: boolean; camera?: boolean }): Promise<void> {
    return this.request<void>('POST', '/api/calls/set', { body: input, expectVoid: true });
  }

  togglePin(input: {
    accountId: AccountId;
    chatId: ChatId;
    pinned?: boolean;
  }): Promise<ChatSummary> {
    return this.request<ChatSummary>('POST', '/api/chats/pin', {
      body: input,
    });
  }

  toggleArchive(input: {
    accountId: AccountId;
    chatId: ChatId;
    archived?: boolean;
  }): Promise<ChatSummary> {
    return this.request<ChatSummary>('POST', '/api/chats/archive', {
      body: input,
    });
  }

  toggleMute(input: {
    accountId: AccountId;
    chatId: ChatId;
    muted?: boolean;
    mutedUntil?: string | null;
  }): Promise<ChatSummary> {
    return this.request<ChatSummary>('POST', '/api/chats/mute', {
      body: input,
    });
  }

  markRead(input: {
    accountId: AccountId;
    chatId: ChatId;
    upToMessageId?: MessageId;
  }): Promise<void> {
    return this.request<void>('POST', '/api/chats/read', {
      body: input,
      expectVoid: true,
    });
  }

  markPlayed(input: { accountId: AccountId; chatId: ChatId; messageId: MessageId }): Promise<void> {
    return this.request<void>('POST', '/api/messages/played', { body: input, expectVoid: true });
  }

  saveDraft(input: { accountId: AccountId; chatId: ChatId; text: string }): Promise<void> {
    return this.request<void>('POST', '/api/chats/draft', {
      body: input,
      expectVoid: true,
    });
  }

  sendPresence(input: {
    accountId: AccountId;
    chatId: ChatId;
    state: OutboundPresenceState;
  }): Promise<void> {
    return this.request<void>('POST', '/api/chats/presence', {
      body: input,
      expectVoid: true,
    });
  }

  // Messages
  listMessages(input: {
    accountId: AccountId;
    chatId: ChatId;
    beforeCursor?: string;
    afterCursor?: string;
    limit?: number;
  }): Promise<{ items: MessageRecord[]; prevCursor?: string; nextCursor?: string }> {
    return this.request<{ items: MessageRecord[]; prevCursor?: string; nextCursor?: string }>(
      'GET',
      '/api/messages',
      {
        query: {
          accountId: input.accountId,
          chatId: input.chatId,
          beforeCursor: input.beforeCursor,
          afterCursor: input.afterCursor,
          limit: input.limit,
        },
      },
    );
  }

  linkPreview(input: { url: string }): Promise<LinkPreview | null> {
    return this.request<LinkPreview | null>('GET', '/api/preview', { query: input });
  }

  async sendMessage(input: SendMessageInput): Promise<MessageRecord> {
    return this.request<MessageRecord>('POST', '/api/messages', {
      body: await this.handOver(input),
      slow: true,
    });
  }

  resendMessage(input: { accountId: AccountId; chatId: ChatId; messageId: MessageId }): Promise<MessageRecord> {
    return this.request<MessageRecord>('POST', '/api/messages/resend', { body: input, slow: true });
  }

  /** Files are in this window; the engine gets them first, then the message that names them. */
  private async handOver(input: SendMessageInput): Promise<SendMessageInput> {
    if (input.voiceNote) {
      const { url } = input.voiceNote;
      if (!url || url.startsWith('/api/file')) return input;
      const mediaId = await this.upload(input.accountId, url, input.voiceNote.mimeType);
      return { ...input, voiceNote: { ...input.voiceNote, mediaId, url: '' } };
    }
    if (!input.media) return input;
    const { fullUrl, kind, mimeType, fileName } = input.media;
    const thumbUrl =
      kind === 'image' || kind === 'sticker' ? undefined : await smallJpeg(input.media.thumbUrl, 480);
    if (!fullUrl || fullUrl.startsWith('/api/file')) return { ...input, media: { ...input.media, thumbUrl } };
    const mediaId = await this.upload(input.accountId, fullUrl, mimeType, fileName);
    // A sticker's sound is with the engine already
    const soundUrl = input.media.soundUrl?.startsWith('/api/sticker/sound') ? input.media.soundUrl : undefined;
    return { ...input, media: { ...input.media, mediaId, thumbUrl, fullUrl: undefined, soundUrl } };
  }

  private async upload(accountId: AccountId, url: string, mimeType: string, name = ''): Promise<string> {
    this.assertAlive();
    try {
      const got = await fetch(url, { referrerPolicy: 'no-referrer', credentials: 'omit' });
      // What the engine says about a missing file isn't the file
      if (!got.ok) throw await parseErrorResponse(got);
      const file = await got.blob();
      const answer = await fetch(`${this.uploadUrl}?${new URLSearchParams({ accountId, name })}`, {
        method: 'POST',
        headers: {
          'Content-Type': mimeType,
          ...(this.authToken ? { Authorization: `Bearer ${this.authToken}` } : {}),
        },
        body: file,
      });
      if (!answer.ok) throw await parseErrorResponse(answer);
      return ((await answer.json()) as { id: string }).id;
    } catch (err) {
      if (err instanceof LannerTransportError) throw err;
      throw new LannerTransportError({ code: 'STORAGE', message: 'The file couldn’t be read.', retryable: true });
    }
  }

  editMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    text: string;
    mentions?: Mention[];
  }): Promise<MessageRecord> {
    return this.request<MessageRecord>('PATCH', '/api/messages', {
      body: input,
    });
  }

  deleteMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    scope?: 'me' | 'everyone';
  }): Promise<MessageRecord> {
    return this.request<MessageRecord>('DELETE', '/api/messages', {
      body: input,
    });
  }

  toggleReaction(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    emoji: string;
  }): Promise<MessageRecord> {
    return this.request<MessageRecord>('POST', '/api/messages/reaction', {
      body: input,
    });
  }

  starMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    starred: boolean;
  }): Promise<MessageRecord> {
    return this.request<MessageRecord>('POST', '/api/messages/star', {
      body: input,
    });
  }

  votePoll(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    optionId: string;
  }): Promise<MessageRecord> {
    return this.request<MessageRecord>('POST', '/api/messages/poll/vote', {
      body: input,
    });
  }

  // Search
  searchMessages(input: {
    accountId: AccountId;
    query: string;
    chatId?: ChatId;
    kind?: MessageKind;
    limit?: number;
  }): Promise<{ items: SearchHit[]; tookMs: number }> {
    return this.request<{ items: SearchHit[]; tookMs: number }>('GET', '/api/search', {
      query: {
        accountId: input.accountId,
        query: input.query,
        chatId: input.chatId,
        kind: input.kind,
        limit: input.limit,
      },
    });
  }

  // Media
  listMedia(input: {
    accountId: AccountId;
    chatId: ChatId;
    category?: 'media' | 'documents' | 'links';
  }): Promise<{ items: MediaItem[] }> {
    return this.request<{ items: MediaItem[] }>('GET', '/api/media', {
      query: {
        accountId: input.accountId,
        chatId: input.chatId,
        category: input.category,
      },
    });
  }

  // Local Backups & Portable Exports
  listBackups(input?: { accountId?: AccountId }): Promise<BackupInfo[]> {
    return this.request<BackupInfo[]>('GET', '/api/backups', {
      query: {
        accountId: input?.accountId,
      },
    });
  }

  createBackup(input: {
    accountId: AccountId;
    encrypted?: boolean;
    includesMedia?: boolean;
    passphrase?: string;
  }): Promise<BackupInfo> {
    return this.request<BackupInfo>('POST', '/api/backups', {
      body: input,
      slow: true,
    });
  }

  exportChat(input: {
    accountId: AccountId;
    chatId: ChatId;
    format: 'json' | 'html';
    includeMedia?: boolean;
  }): Promise<ExportResult> {
    return this.request<ExportResult>('POST', '/api/chats/export', {
      body: input,
      slow: true,
    });
  }

  // Updater
  getUpdateState(): Promise<UpdateState> {
    return this.request<UpdateState>('GET', '/api/updater');
  }

  checkForUpdates(input?: { includeCanary?: boolean }): Promise<UpdateInfo | null> {
    return this.request<UpdateInfo | null>('POST', '/api/updater/check', {
      body: input ?? {},
    });
  }

  downloadUpdate(input?: { version?: string }): Promise<UpdateState> {
    return this.request<UpdateState>('POST', '/api/updater/download', {
      body: input ?? {},
    });
  }

  applyUpdate(): Promise<UpdateState> {
    return this.request<UpdateState>('POST', '/api/updater/apply');
  }
}
