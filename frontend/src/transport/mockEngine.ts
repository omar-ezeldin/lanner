import { withReaction } from '@/lib/channels';
import { madeUpPreview } from './madeUpPreview';
import { saveGifKey, savedGifKey, searchGiphy } from './giphy';
import { detectTextDirection } from '@/lib/bidi';
import { normalizeSearchText } from '@/lib/format';
import {
  DEMO_GIFS,
  DEMO_STICKERS,
  createInitialFixtureState,
  type AccountFixtureStore,
  type InitialFixtureState,
} from './fixtures';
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
  type MessageKind,
  type Mention,
  type MessageRecord,
  type MessageStatus,
  type OutboundPresenceState,
  type SearchHit,
  type SendMessageInput,
  type Transport,
  type TransportEvent,
  type Unsubscribe,
  type UpdateInfo,
  type UpdateState,
  type MediaAttachment,
  type StatusPerson,
  type Channel,
  type ChannelPost,
  type ChatParticipant,
  type GroupChange,
  type GroupInvite,
  type GroupResult,
  type ProfileChange,
  STATUS_CHAT,
  LinkPreview,
} from './types';

export interface MockEngineOptions {
  fastTimers?: boolean;
  disableAutoReply?: boolean;
  /** Starts without any linked phone. */
  empty?: boolean;
}

type EventPayloadWithoutMeta =
  | Omit<Extract<TransportEvent, { type: 'account.connection' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'account.updated' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'account.removed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'link.changed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'chats.changed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'status.changed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'channels.changed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'chat.updated' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'chat.removed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'call.changed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'typing.changed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'message.created' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'message.updated' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'message.deleted' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'message.status' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'message.progress' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'message.info' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'backup.progress' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'backup.completed' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'update.available' }>, 'seq' | 'emittedAt'>
  | Omit<Extract<TransportEvent, { type: 'update.progress' }>, 'seq' | 'emittedAt'>;

const URL_REGEX = /https?:\/\/[^\s<>)"']+/gi;
const URL_TEST_REGEX = /https?:\/\/[^\s<>)"']+/i;

const AUTO_REPLIES: Record<ChatId, { en: string[]; ar: string[] }> = {
  'chat-ziad': {
    en: ['Okay, see you there', 'Haha fine', 'Wait, let me ask Youssef', 'Sure, no problem'],
    ar: ['تمام يا كريم', 'ماشي، أشوفك هناك', 'ههههه حاضر', 'ثواني أسأل يوسف'],
  },
  'chat-nour': {
    en: ['Sounds good, let’s meet at 8 then', 'Perfect, I’ll bring my notes too'],
    ar: ['تمام، يبقى الساعة ٨', 'ممتاز، هجيب الملاحظات معايا'],
  },
  'chat-hana': {
    en: ['Thanks Karim, I’ll check it today', 'Great, talk tomorrow'],
    ar: ['شكراً يا كريم، هراجعها وأرد عليك'],
  },
};

function clone<T>(value: T): T {
  return structuredClone(value);
}

const ARABIC_DIACRITIC_REGEX = /[\u064B-\u065F\u0670]/;

function buildSnippet(text: string, rawQuery: string): string {
  const trimmed = text.trim();
  const codePoints = Array.from(trimmed);
  if (codePoints.length <= 120) {
    return trimmed;
  }

  let normalizedText = '';
  const normToOrigCpIdx: number[] = [];
  for (let cpIdx = 0; cpIdx < codePoints.length; cpIdx++) {
    const normPiece = normalizeSearchText(codePoints[cpIdx]!);
    for (let k = 0; k < normPiece.length; k++) {
      normalizedText += normPiece[k];
      normToOrigCpIdx.push(cpIdx);
    }
  }

  const normalizedQuery = normalizeSearchText(rawQuery.trim());
  const firstToken = normalizedQuery.split(/\s+/).filter(Boolean)[0] ?? '';
  const idx = firstToken ? normalizedText.indexOf(firstToken) : -1;

  if (idx === -1) {
    return `${codePoints.slice(0, 117).join('')}…`;
  }

  const origMatchStart = normToOrigCpIdx[idx] ?? 0;
  const lastNormIdx = Math.min(normToOrigCpIdx.length - 1, idx + firstToken.length - 1);
  const origMatchEnd = (normToOrigCpIdx[lastNormIdx] ?? origMatchStart) + 1;

  let startCp = Math.max(0, origMatchStart - 32);
  while (startCp > 0 && ARABIC_DIACRITIC_REGEX.test(codePoints[startCp]!)) {
    startCp -= 1;
  }

  let endCp = Math.min(codePoints.length, origMatchEnd + 64);
  while (endCp < codePoints.length && ARABIC_DIACRITIC_REGEX.test(codePoints[endCp]!)) {
    endCp += 1;
  }

  const prefix = startCp > 0 ? '…' : '';
  const suffix = endCp < codePoints.length ? '…' : '';
  return `${prefix}${codePoints.slice(startCp, endCp).join('')}${suffix}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function computeDeterministicHex(seed: string): string {
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  let result = '';
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < seed.length; i++) {
      const ch = seed.charCodeAt(i) + round * 31;
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    result += (h1 >>> 0).toString(16).padStart(8, '0');
    result += (h2 >>> 0).toString(16).padStart(8, '0');
  }
  return result.slice(0, 64);
}

function toChatSummary(details: ChatDetails): ChatSummary {
  const {
    description: _description,
    phoneNumber: _phoneNumber,
    participants: _participants,
    starredCount: _starredCount,
    mediaCount: _mediaCount,
    createdAt: _createdAt,
    ...summary
  } = details;
  return clone(summary);
}


export class MockEngine implements Transport {
  private readonly state: InitialFixtureState;
  private readonly fastTimers: boolean;
  private readonly disableAutoReply: boolean;
  private readonly listeners = new Set<(event: TransportEvent) => void>();
  private readonly activeTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly pendingDelayRejectors = new Set<(err: Error) => void>();
  private readonly lastOutboundPresence = new Map<string, OutboundPresenceState>();

  private seq = 0;
  private idCounter = 1000;
  private autoReplyIndex = 0;
  private destroyed = false;
  private updateState: UpdateState;

  constructor(options: MockEngineOptions = {}) {
    this.state = createInitialFixtureState();
    if (options.empty) {
      this.state.accountsById = {};
      this.state.accountOrder = [];
    }
    this.fastTimers = options.fastTimers ?? false;
    this.disableAutoReply = options.disableAutoReply ?? false;
    this.updateState = {
      currentVersion: this.state.appVersion,
      channel: this.state.channel,
      phase: 'available',
      availableUpdate: clone(this.state.availableUpdate),
      progress: 0,
      bytesDownloaded: 0,
      totalBytes: this.state.availableUpdate.assetSizeBytes,
      lastCheckedAt: '2026-12-20T15:00:00Z',
    };
  }

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}-${this.idCounter}`;
  }

  private scheduleTimer(fn: () => void, delayMs: number): void {
    if (this.destroyed) {
      return;
    }
    const timer = setTimeout(() => {
      this.activeTimers.delete(timer);
      if (!this.destroyed) {
        fn();
      }
    }, delayMs);
    this.activeTimers.add(timer);
  }

  private delay(ms: number): Promise<void> {
    if (this.destroyed) {
      return Promise.reject(
        new LannerTransportError({
          code: 'DISCONNECTED',
          message: 'MockEngine destroyed',
          retryable: false,
        }),
      );
    }

    return new Promise((resolve, reject) => {
      const onReject = (err: Error) => {
        this.pendingDelayRejectors.delete(onReject);
        reject(err);
      };
      this.pendingDelayRejectors.add(onReject);

      const timer = setTimeout(() => {
        this.activeTimers.delete(timer);
        this.pendingDelayRejectors.delete(onReject);
        if (!this.destroyed) {
          resolve();
        }
      }, ms);
      this.activeTimers.add(timer);
    });
  }

  private emit(payload: EventPayloadWithoutMeta): void {
    if (this.destroyed) {
      return;
    }
    this.seq += 1;
    const event = {
      ...payload,
      seq: this.seq,
      emittedAt: new Date().toISOString(),
    } as TransportEvent;

    for (const listener of this.listeners) {
      listener(clone(event));
    }
  }

  private getAccountStore(accountId: AccountId): AccountFixtureStore {
    const store = this.state.accountsById[accountId];
    if (!store) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Account not found: ${accountId}`,
        retryable: false,
        details: { accountId },
      });
    }
    return store;
  }

  private getChatStore(
    accountId: AccountId,
    chatId: ChatId,
  ): { accountStore: AccountFixtureStore; chat: ChatDetails; messages: MessageRecord[] } {
    const accountStore = this.getAccountStore(accountId);
    const chat = accountStore.chats[chatId];
    if (!chat) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Chat ${chatId} not found in account ${accountId}`,
        retryable: false,
        details: { accountId, chatId },
      });
    }
    const messages = accountStore.messagesByChat[chatId] ?? [];
    accountStore.messagesByChat[chatId] = messages;
    return { accountStore, chat, messages };
  }

  private refreshChatMeta(chat: ChatDetails, messages: MessageRecord[]): void {
    const latest = messages.filter((m) => !(m.deleted && m.deletedScope === 'me')).at(-1);
    chat.lastMessage = latest ? clone(latest) : undefined;
    const [newest] = messages
      .filter((m) => !m.deleted)
      .flatMap((message) => message.reactions.filter((r) => message.fromMe || r.fromMe).map((r) => ({ ...r, message })))
      .filter((r) => latest && r.updatedAt > latest.createdAt)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    chat.lastReaction = newest && { emoji: newest.emoji, senderName: newest.senderName ?? '', fromMe: newest.fromMe, message: clone(newest.message) };
    if (latest) {
      chat.lastActivityAt = latest.createdAt;
    }
    chat.starredCount = messages.filter((m) => m.isStarred && !m.deleted).length;
    chat.mediaCount = messages.filter(
      (m) => !m.deleted && (m.media || m.voiceNote || URL_TEST_REGEX.test(m.body)),
    ).length;
  }

  private recomputeAccountUnread(accountStore: AccountFixtureStore): void {
    accountStore.account.unreadTotal = Object.values(accountStore.chats)
      .filter((c) => !c.isArchived)
      .reduce((sum, c) => sum + c.unreadCount, 0);
  }

  // --- Lifecycle & Subscription ---

  async connect(): Promise<void> {
    for (const accountId of this.state.accountOrder) {
      const store = this.state.accountsById[accountId];
      if (!store) continue;
      store.account.connectionState = 'connected';
      this.emit({
        type: 'account.connection',
        accountId,
        state: 'connected',
      });
    }
  }

  async disconnect(): Promise<void> {
    for (const accountId of this.state.accountOrder) {
      const store = this.state.accountsById[accountId];
      if (!store) continue;
      store.account.connectionState = 'disconnected';
      this.emit({
        type: 'account.connection',
        accountId,
        state: 'disconnected',
      });
    }
  }

  subscribe(listener: (event: TransportEvent) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async getBootstrapSnapshot(): Promise<BootstrapSnapshot> {
    return {
      accounts: this.state.accountOrder
        .map((id) => this.state.accountsById[id]?.account)
        .filter((a): a is AccountSummary => Boolean(a))
        .map((a) => clone(a)),
      activeAccountId: this.state.accountOrder[0] ?? null,
      appVersion: this.updateState.currentVersion,
      channel: this.updateState.channel,
      lastSeq: this.seq,
    };
  }

  destroy(): void {
    this.destroyed = true;
    for (const timer of this.activeTimers) {
      clearTimeout(timer);
    }
    this.activeTimers.clear();
    this.listeners.clear();

    const destroyError = new LannerTransportError({
      code: 'DISCONNECTED',
      message: 'MockEngine destroyed',
      retryable: false,
    });
    for (const reject of Array.from(this.pendingDelayRejectors)) {
      reject(destroyError);
    }
    this.pendingDelayRejectors.clear();
  }

  // --- Accounts ---

  async listAccounts(): Promise<AccountSummary[]> {
    return this.state.accountOrder
      .map((id) => this.state.accountsById[id]?.account)
      .filter((a): a is AccountSummary => Boolean(a))
      .map((a) => clone(a));
  }

  readonly demo = true;
  private linkRun = 0;
  private quiet = true;
  private hidden = true;

  /** A made-up phone scans it after a while. */
  async startLink(input: { accountId?: AccountId; phoneNumber?: string }): Promise<LinkState> {
    const run = ++this.linkRun;
    const tell = (link: LinkState) => {
      if (run === this.linkRun) this.emit({ type: 'link.changed', link });
    };
    const waiting = (n: number): LinkState => ({
      phase: 'waiting',
      qr: `This code is made up and links nothing. ${`${n}`.repeat(180)}`,
      phoneCode: input.phoneNumber ? 'LNNR-DEMO' : undefined,
    });
    this.scheduleTimer(() => tell(waiting(1)), 900);
    this.scheduleTimer(() => tell(waiting(2)), 7000);
    this.scheduleTimer(() => {
      if (run !== this.linkRun) return;
      const id = input.accountId ?? `demo-${this.nextId('phone')}`;
      if (!this.state.accountsById[id]) {
        this.state.accountsById[id] = {
          account: {
            id,
            label: 'New phone',
            displayName: 'New phone',
            phoneNumber: input.phoneNumber ?? '+00 000 000',
            accentColor: '#10b981',
            avatarColor: '#162922',
            connectionState: 'connected',
            unreadTotal: 0,
          },
          chats: {},
          messagesByChat: {},
          backups: [],
          contacts: [], statuses: [], channels: [],
        };
        this.state.accountOrder.push(id);
      }
      const { account } = this.state.accountsById[id]!;
      account.connectionState = 'connected';
      account.problem = undefined;
      this.emit({ type: 'account.updated', account: clone(account) });
      tell({ phase: 'done', accountId: id });
    }, 12_000);
    return { phase: 'starting' };
  }

  async cancelLink(): Promise<void> {
    this.linkRun += 1;
  }

  async unlinkAccount(input: { accountId: AccountId }): Promise<void> {
    this.getAccountStore(input.accountId);
    delete this.state.accountsById[input.accountId];
    this.state.accountOrder = this.state.accountOrder.filter((id) => id !== input.accountId);
    this.emit({ type: 'account.removed', accountId: input.accountId });
  }

  async reconnectAccount(input: { accountId: AccountId }): Promise<void> {
    const { account } = this.getAccountStore(input.accountId);
    account.connectionState = 'connected';
    account.problem = undefined;
    this.emit({ type: 'account.connection', accountId: account.id, state: 'connected' });
  }

  async getQuiet(): Promise<boolean> {
    return this.quiet;
  }

  async setQuiet(input: { on: boolean }): Promise<void> {
    this.quiet = input.on;
  }

  async getHidden(): Promise<boolean> {
    return this.hidden;
  }

  async setHidden(input: { on: boolean }): Promise<void> {
    this.hidden = input.on;
  }

  async getDesktopSettings(): Promise<null> {
    return null;
  }

  async setDesktopSettings(): Promise<void> {}

  async previewNotification(): Promise<void> {}

  async setLooking(): Promise<void> {
    // Nobody is there to see it
  }

  // --- Chats ---

  async listChats(input: {
    accountId: AccountId;
    filter?: ChatFilter;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: ChatSummary[]; nextCursor?: string }> {
    const store = this.getAccountStore(input.accountId);
    const filter = input.filter ?? 'all';

    const filtered = Object.values(store.chats).filter((chat) => {
      // Opened from the contacts, nothing written yet
      if (!chat.lastMessage && !chat.isGroup && !chat.isSelfChat && !this.cleared.has(chat)) return false;
      switch (filter) {
        case 'archived':
          return chat.isArchived;
        case 'unread':
          return !chat.isArchived && (chat.unreadCount > 0 || Boolean(chat.markedUnread));
        case 'favorites':
          return !chat.isArchived && Boolean(chat.isFavorite);
        case 'groups':
          return !chat.isArchived && chat.isGroup;
        case 'pinned':
          return !chat.isArchived && chat.isPinned;
        case 'all':
          return !chat.isArchived;
        default:
          return !chat.isArchived && Boolean(chat.labels?.includes(filter.slice('label:'.length)));
      }
    });

    filtered.sort((a, b) => {
      if (a.isPinned !== b.isPinned) {
        return a.isPinned ? -1 : 1;
      }
      return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
    });

    if (input.limit !== undefined && input.limit <= 0) {
      return { items: [], nextCursor: undefined };
    }

    const limit = input.limit ?? filtered.length;
    const parsedCursor = input.cursor ? Number.parseInt(input.cursor, 10) : 0;
    const startIdx = Number.isFinite(parsedCursor) && parsedCursor > 0 ? parsedCursor : 0;
    const slice = filtered.slice(startIdx, startIdx + limit);
    const nextCursor =
      startIdx + limit < filtered.length ? String(startIdx + limit) : undefined;

    return {
      items: slice.map(toChatSummary),
      nextCursor,
    };
  }

  async getChat(input: { accountId: AccountId; chatId: ChatId }): Promise<ChatDetails> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    return clone(chat);
  }

  async listStickers(input: { accountId: AccountId }): Promise<ClipChoice[]> {
    const store = this.getAccountStore(input.accountId);
    const kept = this.stickersKept.get(input.accountId) ?? new Set<string>();
    const mine = Object.values(store.messagesByChat).flat().filter((m) => m.fromMe && m.kind === 'sticker' && !m.deleted);
    const list = DEMO_STICKERS.map((s) => {
      const usedAt = mine.filter((m) => m.media?.fullUrl === s.url).map((m) => m.createdAt).sort().at(-1);
      return { ...s, ...(kept.has(s.url) && { favorite: true }), ...(usedAt && { usedAt }) };
    });
    return clone(list);
  }

  private stickersKept = new Map<string, Set<string>>();

  private stickerUrl(input: { accountId: AccountId; id: string }): string {
    const store = this.getAccountStore(input.accountId);
    const url =
      DEMO_STICKERS.find((s) => s.id === input.id)?.url ??
      Object.values(store.messagesByChat).flat().find((m) => m.id === input.id)?.media?.fullUrl;
    if (!url) throw new LannerTransportError({ code: 'NOT_FOUND', message: 'No such sticker', retryable: false });
    return url;
  }

  async getStickerInfo(input: { accountId: AccountId; id: string }): Promise<StickerInfo> {
    const url = this.stickerUrl(input);
    return { name: 'Around Cairo', owner: 'Lanner demo', favorite: this.stickersKept.get(input.accountId)?.has(url) ?? false };
  }

  async setStickerFavorite(input: { accountId: AccountId; id: string; on: boolean }): Promise<{ onPhone: boolean }> {
    const url = this.stickerUrl(input);
    const kept = this.stickersKept.get(input.accountId) ?? new Set<string>();
    if (input.on) kept.add(url);
    else kept.delete(url);
    this.stickersKept.set(input.accountId, kept);
    return { onPhone: true };
  }

  async searchGifs(input: { accountId: AccountId; query?: string; cursor?: string }): Promise<GifPage> {
    this.getAccountStore(input.accountId);
    const key = savedGifKey();
    if (key) return searchGiphy(key, input.query, input.cursor);
    const wanted = input.query?.trim().toLowerCase() ?? '';
    return {
      items: clone(DEMO_GIFS.filter((g) => g.label.toLowerCase().includes(wanted))),
      needsKey: true,
    };
  }

  async hasGifKey(): Promise<boolean> {
    return savedGifKey() !== null;
  }

  /** Kept in this browser only. The engine keeps it in its own settings file. */
  async setGifKey(input: { key: string | null }): Promise<void> {
    saveGifKey(input.key);
  }

  private refuse(message: string): never {
    throw new LannerTransportError({ code: 'VALIDATION', message, retryable: false });
  }

  private newMembers(accountId: AccountId, ids: string[]): ChatParticipant[] {
    const { contacts } = this.getAccountStore(accountId);
    return ids.flatMap((id) => {
      const c = contacts.find((x) => x.id === id);
      return c ? [{ id, displayName: c.displayName, phoneNumber: c.phoneNumber, avatarColor: c.avatarColor, avatarUrl: c.avatarUrl, role: 'member' as const }] : [];
    });
  }

  private addGroup(accountId: AccountId, id: string, about: Pick<ChatDetails, 'title' | 'description' | 'avatarUrl' | 'participants'>): ChatDetails {
    const store = this.getAccountStore(accountId);
    const now = new Date().toISOString();
    const chat: ChatDetails = {
      id, accountId, ...about, isGroup: true, avatarColor: '#3f5f80', unreadCount: 0, isPinned: false, isArchived: false, isMuted: false,
      lastActivityAt: now, createdAt: now, starredCount: 0, mediaCount: 0,
    };
    store.chats[id] = chat;
    store.messagesByChat[id] = [];
    this.emitChat(accountId, chat);
    return chat;
  }

  async createGroup(input: { accountId: AccountId; group: GroupChange }): Promise<GroupResult> {
    const { title = '', description, picture, addMembers = [] } = input.group;
    if (!title.trim()) this.refuse('A group needs a name.');
    if (addMembers.length === 0) this.refuse('Choose somebody for the group.');
    const me: ChatParticipant = { id: 'me', displayName: 'You', avatarColor: '#3f5f80', role: 'admin' };
    const chat = this.addGroup(input.accountId, this.nextId('group'), {
      title, description, avatarUrl: picture || undefined, participants: [me, ...this.newMembers(input.accountId, addMembers)],
    });
    return { chat: clone(chat) };
  }

  async changeGroup(input: { accountId: AccountId; chatId: ChatId; change: GroupChange }): Promise<GroupResult> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    const { title, description, picture, addMembers, ...rules } = input.change;
    if (title !== undefined) chat.title = title;
    if (description !== undefined) chat.description = description || undefined;
    if (picture !== undefined) chat.avatarUrl = picture || undefined;
    if (Object.keys(rules).length > 0) chat.rules = { ...chat.rules, ...rules };
    // The last one in the list only lets contacts of theirs add them
    const shy: string[] = addMembers?.filter((id) => id === 'user-youssef') ?? [];
    chat.participants.push(...this.newMembers(input.accountId, addMembers?.filter((id) => !shy.includes(id)) ?? []));
    this.emitChat(input.accountId, chat);
    return { chat: clone(chat), notAdded: this.newMembers(input.accountId, shy).map((p) => p.displayName) };
  }

  private readonly links = new Map<ChatId, string>();
  async groupLink(input: { accountId: AccountId; chatId: ChatId; reset?: boolean }): Promise<string> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    if (chat.participants.find((p) => p.id === 'me')?.role !== 'admin') this.refuse('Only an admin can do this.');
    let link = this.links.get(chat.id);
    if (!link || input.reset) this.links.set(chat.id, (link = `https://chat.whatsapp.com/Made0Up${this.nextId('x').replace(/\W/g, '').padEnd(15, 'x').slice(-15)}`));
    return link;
  }

  /** Every link leads to the same made-up group, except one that ends with "old". */
  async lookAtInvite(input: { accountId: AccountId; link: string }): Promise<GroupInvite> {
    if (input.link.endsWith('old')) this.refuse('This link was reset. Ask for a new one.');
    const known = this.getAccountStore(input.accountId).chats['group-chess'];
    return {
      id: 'group-chess', title: 'Chess on Thursdays', description: 'Two boards, tea, and nobody keeps score. الكل مرحب بيه', memberCount: 23,
      avatarUrl: '/avatars/peak.svg', needsApproval: input.link.endsWith('ask'), isIn: Boolean(known && !known.hasLeft),
    };
  }

  async joinGroup(input: { accountId: AccountId; link: string }): Promise<GroupResult> {
    const group = await this.lookAtInvite(input);
    if (group.needsApproval) return {};
    const chat = this.addGroup(input.accountId, group.id, {
      title: group.title, description: group.description, avatarUrl: group.avatarUrl,
      participants: [
        { id: 'chess-1', displayName: 'Laila Samir', phoneNumber: '+20 100 000 0061', avatarColor: '#8c4a38', role: 'admin' },
        { id: 'me', displayName: 'You', avatarColor: '#3f5f80', role: 'member' },
      ],
    });
    return { chat: clone(chat) };
  }

  private readonly abouts = new Map<AccountId, string>();
  async setProfile(input: { accountId: AccountId; change: ProfileChange }): Promise<void> {
    const { account } = this.getAccountStore(input.accountId);
    const { name, about, picture } = input.change;
    if (name !== undefined) account.displayName = name;
    if (about !== undefined) this.abouts.set(account.id, about);
    if (picture !== undefined) account.avatarUrl = picture || undefined;
    this.emit({ type: 'account.updated', account: clone(account) });
    const { chats } = this.getAccountStore(input.accountId);
    for (const chat of Object.values(chats).filter((c) => c.isSelfChat)) {
      chat.title = `${account.displayName} (You)`;
      chat.avatarUrl = account.avatarUrl;
      this.emit({ type: 'chat.updated', accountId: account.id, chat: clone(chat) });
    }
  }

  async listChannels(input: { accountId: AccountId }): Promise<Channel[]> {
    const { channels } = this.getAccountStore(input.accountId);
    return clone(
      channels
        .filter((c) => c.following)
        .map(({ posts, ...c }) => ({ ...c, last: posts.at(-1) }))
        .sort((a, b) => (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? '')),
    );
  }

  private channel(accountId: AccountId, id: string) {
    const found = this.getAccountStore(accountId).channels.find((c) => c.id === id);
    if (!found) this.refuse('This isn’t a channel.');
    return found!;
  }

  async listChannelPosts(input: { accountId: AccountId; channelId: string; before?: number }): Promise<ChannelPost[]> {
    const { posts } = this.channel(input.accountId, input.channelId);
    return clone(posts.filter((p) => !input.before || p.serverId < input.before).slice(-30));
  }

  async seeChannel(input: { accountId: AccountId; channelId: string; serverIds: number[] }): Promise<void> {
    const channel = this.channel(input.accountId, input.channelId);
    if (!channel.unread) return;
    channel.unread = 0;
    this.emit({ type: 'channels.changed', accountId: input.accountId });
  }

  /** Every link leads to the one channel that isn't followed at first. */
  async lookAtChannel(input: { accountId: AccountId; link: string }): Promise<Channel> {
    if (input.link.endsWith('old')) this.refuse('There is no channel behind this link.');
    const { posts, ...channel } = this.channel(input.accountId, 'channel-kitchen');
    return clone({ ...channel, last: posts.at(-1) });
  }

  async followChannel(input: { accountId: AccountId; channelId: string; on: boolean }): Promise<void> {
    this.channel(input.accountId, input.channelId).following = input.on;
    this.emit({ type: 'channels.changed', accountId: input.accountId });
  }

  async reactToPost(input: { accountId: AccountId; channelId: string; postId: string; serverId: number; emoji: string }): Promise<void> {
    const post = this.channel(input.accountId, input.channelId).posts.find((p) => p.id === input.postId);
    if (post) Object.assign(post, withReaction(post, input.emoji));
  }

  async listStatuses(input: { accountId: AccountId }): Promise<StatusPerson[]> {
    const { statuses } = this.getAccountStore(input.accountId);
    const newest = (p: StatusPerson) => p.posts.at(-1)!.createdAt;
    return clone(statuses.filter((p) => p.posts.length > 0)).sort(
      (a, b) => Number(b.id === 'me') - Number(a.id === 'me') || newest(b).localeCompare(newest(a)),
    );
  }

  async seeStatus(input: { accountId: AccountId; id: string }): Promise<void> {
    const post = this.getAccountStore(input.accountId).statuses.flatMap((p) => p.posts).find((p) => p.id === input.id);
    if (!post || post.seen) return;
    post.seen = true;
    this.emit({ type: 'status.changed', accountId: input.accountId });
  }

  async postStatus(input: { accountId: AccountId; body: string; background?: string; media?: MediaAttachment }): Promise<void> {
    const { account, statuses } = this.getAccountStore(input.accountId);
    const id = this.nextId('status');
    let mine = statuses.find((p) => p.id === 'me');
    if (!mine) statuses.push((mine = { id: 'me', name: account.displayName, avatarUrl: account.avatarUrl, posts: [] }));
    mine.posts.push({
      id, chatId: STATUS_CHAT, accountId: input.accountId, senderId: 'me', fromMe: true, kind: (input.media?.kind as MessageKind) ?? 'text',
      body: input.body, dir: detectTextDirection(input.body), status: 'sent', reactions: [], isStarred: false, seen: true,
      background: input.media ? undefined : input.background, media: input.media && { ...clone(input.media), mediaId: id },
      createdAt: new Date().toISOString(),
    });
    this.emit({ type: 'status.changed', accountId: input.accountId });
  }

  async deleteStatus(input: { accountId: AccountId; id: string }): Promise<void> {
    for (const p of this.getAccountStore(input.accountId).statuses) p.posts = p.posts.filter((post) => post.id !== input.id);
    this.emit({ type: 'status.changed', accountId: input.accountId });
  }

  async getPerson(input: { accountId: AccountId; id: string }): Promise<Person> {
    const store = this.getAccountStore(input.accountId);
    const groups = Object.values(store.chats).filter((c) => c.isGroup && !c.hasLeft && c.participants.some((p) => p.id === input.id));
    const member = groups.flatMap((c) => c.participants).find((p) => p.id === input.id);
    const contact = store.contacts.find((c) => c.id === input.id);
    const isMe = input.id === 'me';
    const me = store.account;
    if (!contact && !member) throw new LannerTransportError({ code: 'NOT_FOUND', message: 'Nobody with this id', retryable: false });
    return clone({
      ...(contact ?? { id: input.id, displayName: member!.displayName, avatarColor: member!.avatarColor }),
      phoneNumber: (isMe ? me.phoneNumber : (contact ?? member)?.phoneNumber) ?? '',
      avatarUrl: (contact ?? member)?.avatarUrl,
      ...(isMe && { isMe, displayName: me.displayName, avatarUrl: me.avatarUrl, about: this.abouts.get(me.id) ?? 'Building things, slowly' }),
      groups: isMe ? [] : groups.map(({ id, title, avatarUrl }) => ({ id, title, avatarUrl })),
    });
  }

  async listContacts(input: { accountId: AccountId }): Promise<Contact[]> {
    const { contacts } = this.getAccountStore(input.accountId);
    return clone(contacts).sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  async startChat(input: {
    accountId: AccountId;
    contactId?: string;
    phoneNumber?: string;
  }): Promise<ChatDetails> {
    const store = this.getAccountStore(input.accountId);
    const digits = (text = '') => text.replace(/\D/g, '').replace(/^(00)?20|^0/, '');
    const wanted = digits(input.phoneNumber);
    // Somebody from a group can be written to as well, without being a contact
    const member = Object.values(store.chats)
      .flatMap((c) => c.participants)
      .find((p) => p.id !== 'me' && p.id === input.contactId);
    const contact: Contact | undefined =
      store.contacts.find((c) =>
        input.contactId ? c.id === input.contactId : digits(c.phoneNumber) === wanted,
      ) ?? (member?.phoneNumber ? { ...member, phoneNumber: member.phoneNumber } : undefined);
    const phoneNumber = contact?.phoneNumber ?? input.phoneNumber?.trim();
    if (!phoneNumber || (!contact && (input.contactId || wanted.length < 7))) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: 'This number is not on WhatsApp',
        retryable: false,
      });
    }

    const known = Object.values(store.chats).find(
      (chat) =>
        !chat.isGroup &&
        !chat.isSelfChat &&
        (digits(chat.phoneNumber) === digits(phoneNumber) ||
          (contact !== undefined && chat.participants.some((p) => p.id === contact.id))),
    );
    if (known) return clone(known);

    const id = contact?.id ?? `direct-${digits(phoneNumber)}`;
    const title = contact?.displayName ?? phoneNumber;
    const avatarColor = contact?.avatarColor ?? '#60A5FA';
    const chat: ChatDetails = {
      id,
      accountId: input.accountId,
      title,
      description: contact?.about,
      phoneNumber,
      isGroup: false,
      avatarColor,
      avatarUrl: contact?.avatarUrl,
      unreadCount: 0,
      isPinned: false,
      isArchived: false,
      isMuted: false,
      mutedUntil: null,
      lastActivityAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      participants: [
        {
          id: contact?.id ?? `user-${digits(phoneNumber)}`,
          displayName: title,
          phoneNumber,
          avatarColor,
          avatarUrl: contact?.avatarUrl,
        },
      ],
      starredCount: 0,
      mediaCount: 0,
    };
    store.chats[id] = chat;
    store.messagesByChat[id] = [];
    return clone(chat);
  }

  /** Emptied by hand: such a chat stays in the list. */
  private readonly cleared = new WeakSet<ChatDetails>();

  private emitChat(accountId: AccountId, chat: ChatDetails): ChatSummary {
    const summary = toChatSummary(chat);
    this.emit({ type: 'chat.updated', accountId, chat: summary });
    return summary;
  }

  async updateChat(input: { accountId: AccountId; chatId: ChatId; change: ChatChange }): Promise<ChatSummary> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    const { voiceSpeed, ...change } = input.change;
    Object.assign(chat, clone(change));
    if (voiceSpeed !== undefined) chat.voiceSpeed = voiceSpeed ?? undefined;
    return this.emitChat(input.accountId, chat);
  }

  async clearChat(input: { accountId: AccountId; chatId: ChatId }): Promise<void> {
    const { accountStore, chat, messages } = this.getChatStore(input.accountId, input.chatId);
    messages.length = 0;
    chat.unreadCount = 0;
    chat.markedUnread = undefined;
    this.cleared.add(chat);
    this.recomputeAccountUnread(accountStore);
    this.refreshChatMeta(chat, messages);
    this.emitChat(input.accountId, chat);
    this.emit({ type: 'account.updated', account: clone(accountStore.account) });
  }

  async deleteChat(input: { accountId: AccountId; chatId: ChatId }): Promise<void> {
    const { accountStore } = this.getChatStore(input.accountId, input.chatId);
    delete accountStore.chats[input.chatId];
    delete accountStore.messagesByChat[input.chatId];
    this.recomputeAccountUnread(accountStore);
    this.emit({ type: 'chat.removed', accountId: input.accountId, chatId: input.chatId });
    this.emit({ type: 'account.updated', account: clone(accountStore.account) });
  }

  async leaveGroup(input: { accountId: AccountId; chatId: ChatId }): Promise<void> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    chat.hasLeft = true;
    chat.participants = chat.participants.filter((p) => p.id !== 'me');
    this.emitChat(input.accountId, chat);
  }

  async setMember(input: {
    accountId: AccountId;
    chatId: ChatId;
    memberId: string;
    role: 'admin' | 'member' | null;
  }): Promise<ChatDetails> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    if (chat.participants.find((p) => p.id === 'me')?.role !== 'admin') {
      throw new LannerTransportError({
        code: 'VALIDATION',
        message: 'Only an admin can do this',
        retryable: false,
      });
    }
    chat.participants = chat.participants.flatMap((p) =>
      p.id !== input.memberId ? [p] : input.role ? [{ ...p, role: input.role }] : [],
    );
    this.emitChat(input.accountId, chat);
    return clone(chat);
  }

  async pinMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: string;
    pinned: boolean;
  }): Promise<MessageRecord> {
    const { messages } = this.getChatStore(input.accountId, input.chatId);
    const message = messages.find((m) => m.id === input.messageId && !m.deleted);
    if (!message) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Message not found: ${input.messageId}`,
        retryable: false,
      });
    }
    for (const m of messages) {
      const pinned = m === message && input.pinned;
      if (Boolean(m.isPinned) === pinned) continue;
      m.isPinned = pinned;
      this.emit({
        type: 'message.updated',
        accountId: input.accountId,
        chatId: input.chatId,
        message: clone(m),
      });
    }
    return clone(message);
  }

  /** What really happened to the messages sent since the start. */
  /** Its files are in the page already. */
  async prepareFile(): Promise<void> {}

  private receipts = new Map<string, MessageInfo>();

  async getMessageInfo(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: string;
  }): Promise<MessageInfo> {
    const { chat, messages } = this.getChatStore(input.accountId, input.chatId);
    const message = messages.find((m) => m.id === input.messageId);
    if (!message) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Message not found: ${input.messageId}`,
        retryable: false,
      });
    }
    const known = this.receipts.get(message.id);
    if (known) return clone(known);
    const after = (seconds: number) =>
      new Date(Math.min(Date.now(), Date.parse(message.createdAt) + seconds * 1000)).toISOString();
    const delivered = message.status === 'delivered' || message.status === 'read';
    const read = message.status === 'read';
    if (!chat.isGroup) {
      return {
        sentAt: message.createdAt,
        deliveredAt: delivered ? after(2) : undefined,
        readAt: read ? after(95) : undefined,
        playedAt: read && message.voiceNote ? after(140) : undefined,
      };
    }
    return {
      sentAt: message.createdAt,
      people: chat.participants
        .filter((p) => p.id !== 'me')
        .map((p, i) => ({
          id: p.id,
          name: p.displayName,
          deliveredAt: delivered ? after(2 + i) : undefined,
          readAt: read ? after(60 + i * 140) : undefined,
        })),
    };
  }

  /** Played through: nothing is sent, no microphone or camera is opened. */
  private call: Call | null = null;

  private newCall(accountId: AccountId, chat: ChatDetails, incoming: boolean, video: boolean): Call {
    if (this.call) {
      throw new LannerTransportError({
        code: 'VALIDATION',
        message: 'There is a call already',
        retryable: false,
      });
    }
    this.call = {
      id: this.nextId('call'),
      accountId,
      chatId: chat.id,
      title: chat.title,
      avatarUrl: chat.avatarUrl,
      incoming,
      video,
      state: incoming ? 'ringing' : 'calling',
      muted: false,
      camera: video,
      demo: true,
    };
    this.emit({ type: 'call.changed', call: clone(this.call) });
    return clone(this.call);
  }

  /** Does nothing when that call is over by then. */
  private changeCall(id: string, change: Partial<Call>): void {
    const { call } = this;
    if (call?.id !== id) return;
    Object.assign(call, change);
    this.emit({ type: 'call.changed', call: clone(call) });
    if (call.state !== 'ended') return;
    this.call = null;

    // What stays of it in the chat
    const { chat, messages } = this.getChatStore(call.accountId, call.chatId);
    const kind = call.video ? 'Video call' : 'Voice call';
    const seconds = call.answeredAt ? Math.round((Date.now() - Date.parse(call.answeredAt)) / 1000) : 0;
    const how = call.answeredAt
      ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
      : { hungUp: 'cancelled', declined: 'declined', noAnswer: 'no answer', missed: 'missed' }[call.endReason ?? 'hungUp'];
    const note: MessageRecord = {
      id: this.nextId('msg'),
      chatId: chat.id,
      accountId: call.accountId,
      senderId: call.incoming ? chat.id : 'me',
      fromMe: !call.incoming,
      kind: 'system',
      body: `${kind}, ${how} (demo)`,
      dir: 'ltr',
      status: 'read',
      reactions: [],
      isStarred: false,
      createdAt: new Date().toISOString(),
    };
    messages.push(note);
    this.refreshChatMeta(chat, messages);
    this.emit({ type: 'message.created', accountId: call.accountId, chatId: chat.id, message: clone(note) });
    this.emitChat(call.accountId, chat);
  }

  async startCall(input: { accountId: AccountId; chatId: ChatId; video: boolean }): Promise<Call> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    if (chat.isGroup || chat.isSelfChat || chat.isBlocked) {
      throw new LannerTransportError({
        code: 'VALIDATION',
        message: 'This chat can’t be called',
        retryable: false,
      });
    }
    const call = this.newCall(input.accountId, chat, false, input.video);
    const step = this.fastTimers ? 10 : 1100;
    this.scheduleTimer(() => this.changeCall(call.id, { state: 'ringing' }), step);
    this.scheduleTimer(() => {
      if (this.call?.state === 'ringing') {
        this.changeCall(call.id, { state: 'active', answeredAt: new Date().toISOString() });
      }
    }, step * 4);
    return call;
  }

  async rehearseCall(input: { accountId: AccountId; video: boolean }): Promise<Call> {
    const { chats } = this.getAccountStore(input.accountId);
    const chat = Object.values(chats).find((c) => !c.isGroup && !c.isSelfChat && !c.isBlocked && c.avatarUrl);
    if (!chat) {
      throw new LannerTransportError({ code: 'NOT_FOUND', message: 'Nobody to call you', retryable: false });
    }
    const call = this.newCall(input.accountId, chat, true, input.video);
    this.scheduleTimer(
      () => {
        if (this.call?.state === 'ringing') this.changeCall(call.id, { state: 'ended', endReason: 'missed' });
      },
      this.fastTimers ? 100 : 25_000,
    );
    return call;
  }

  async answerCall(input: { callId: string }): Promise<void> {
    if (this.call?.state !== 'ringing' || !this.call.incoming) return;
    this.changeCall(input.callId, { state: 'active', answeredAt: new Date().toISOString() });
  }

  async endCall(input: { callId: string }): Promise<void> {
    const declined = this.call?.incoming && this.call.state === 'ringing';
    this.changeCall(input.callId, { state: 'ended', endReason: declined ? 'declined' : 'hungUp' });
  }

  async setCall(input: { callId: string; muted?: boolean; camera?: boolean }): Promise<void> {
    const { callId, ...change } = input;
    this.changeCall(callId, change);
  }

  async togglePin(input: {
    accountId: AccountId;
    chatId: ChatId;
    pinned?: boolean;
  }): Promise<ChatSummary> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    chat.isPinned = input.pinned ?? !chat.isPinned;
    const summary = toChatSummary(chat);
    this.emit({ type: 'chat.updated', accountId: input.accountId, chat: summary });
    return summary;
  }

  async toggleArchive(input: {
    accountId: AccountId;
    chatId: ChatId;
    archived?: boolean;
  }): Promise<ChatSummary> {
    const { accountStore, chat } = this.getChatStore(input.accountId, input.chatId);
    chat.isArchived = input.archived ?? !chat.isArchived;
    if (chat.isArchived) {
      chat.isPinned = false;
    }
    this.recomputeAccountUnread(accountStore);
    const summary = toChatSummary(chat);
    this.emit({ type: 'chat.updated', accountId: input.accountId, chat: summary });
    this.emit({ type: 'account.updated', account: clone(accountStore.account) });
    return summary;
  }

  async toggleMute(input: {
    accountId: AccountId;
    chatId: ChatId;
    muted?: boolean;
    mutedUntil?: string | null;
  }): Promise<ChatSummary> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    if (input.mutedUntil !== undefined) {
      chat.mutedUntil = input.mutedUntil;
      chat.isMuted = Boolean(input.mutedUntil);
    } else {
      const nextMuted = input.muted ?? !chat.isMuted;
      chat.isMuted = nextMuted;
      chat.mutedUntil = nextMuted ? '2027-01-01T00:00:00Z' : null;
    }
    const summary = toChatSummary(chat);
    this.emit({ type: 'chat.updated', accountId: input.accountId, chat: summary });
    return summary;
  }

  async markRead(input: {
    accountId: AccountId;
    chatId: ChatId;
  }): Promise<void> {
    const { accountStore, chat } = this.getChatStore(input.accountId, input.chatId);
    if (chat.unreadCount === 0 && !chat.markedUnread) {
      return;
    }
    chat.unreadCount = 0;
    chat.markedUnread = undefined;
    this.recomputeAccountUnread(accountStore);
    this.emit({ type: 'chat.updated', accountId: input.accountId, chat: toChatSummary(chat) });
    this.emit({ type: 'account.updated', account: clone(accountStore.account) });
  }

  private hear(accountId: AccountId, chatId: ChatId, messageId: string): void {
    const message = this.getChatStore(accountId, chatId).messages.find((m) => m.id === messageId);
    if (!message?.voiceNote || message.voiceNote.listened) return;
    message.voiceNote.listened = true;
    this.emit({ type: 'message.updated', accountId, chatId, message: clone(message) });
  }

  async resendMessage(input: { accountId: AccountId; chatId: ChatId; messageId: string }): Promise<MessageRecord> {
    const { messages } = this.getChatStore(input.accountId, input.chatId);
    const message = messages.find((m) => m.id === input.messageId);
    if (!message || message.status !== 'failed') {
      throw new LannerTransportError({ code: 'VALIDATION', message: 'This message isn’t waiting to be sent', retryable: false });
    }
    const become = (status: MessageStatus) => {
      message.status = status;
      this.emit({ type: 'message.status', accountId: input.accountId, chatId: input.chatId, messageId: message.id, status });
    };
    become('sending');
    this.scheduleTimer(() => become('sent'), this.fastTimers ? 15 : 700);
    return clone(message);
  }

  async markPlayed(input: { accountId: AccountId; chatId: ChatId; messageId: string }): Promise<void> {
    const { messages } = this.getChatStore(input.accountId, input.chatId);
    if (messages.find((m) => m.id === input.messageId)?.fromMe) return;
    this.hear(input.accountId, input.chatId, input.messageId);
  }

  async saveDraft(input: {
    accountId: AccountId;
    chatId: ChatId;
    text: string;
  }): Promise<void> {
    const { chat } = this.getChatStore(input.accountId, input.chatId);
    chat.draftText = input.text || undefined;
    this.emit({ type: 'chat.updated', accountId: input.accountId, chat: toChatSummary(chat) });
  }

  async sendPresence(input: {
    accountId: AccountId;
    chatId: ChatId;
    state: OutboundPresenceState;
  }): Promise<void> {
    if (this.destroyed) {
      throw new LannerTransportError({
        code: 'DISCONNECTED',
        message: 'MockEngine destroyed',
        retryable: false,
      });
    }
    this.getChatStore(input.accountId, input.chatId);
    this.lastOutboundPresence.set(`${input.accountId}:${input.chatId}`, input.state);
  }

  getLastOutboundPresence(
    accountId: AccountId,
    chatId: ChatId,
  ): OutboundPresenceState | undefined {
    return this.lastOutboundPresence.get(`${accountId}:${chatId}`);
  }

  // --- Messages ---

  async listMessages(input: {
    accountId: AccountId;
    chatId: ChatId;
    beforeCursor?: string;
    afterCursor?: string;
    limit?: number;
  }): Promise<{ items: MessageRecord[]; prevCursor?: string; nextCursor?: string }> {
    const { messages } = this.getChatStore(input.accountId, input.chatId);
    let result = messages;

    if (input.beforeCursor) {
      const idx = result.findIndex((m) => m.id === input.beforeCursor);
      if (idx >= 0) {
        result = result.slice(0, idx);
      }
    }
    if (input.afterCursor) {
      const idx = result.findIndex((m) => m.id === input.afterCursor);
      if (idx >= 0) {
        result = result.slice(idx + 1);
      }
    }

    if (input.limit !== undefined) {
      if (input.limit <= 0) {
        return { items: [] };
      }
      if (result.length > input.limit) {
        if (input.afterCursor && !input.beforeCursor) {
          const sliced = result.slice(0, input.limit);
          return {
            items: clone(sliced),
            nextCursor: sliced[sliced.length - 1]?.id,
          };
        }
        const sliced = result.slice(result.length - input.limit);
        return {
          items: clone(sliced),
          prevCursor: sliced[0]?.id,
        };
      }
    }

    return { items: clone(result) };
  }

  async linkPreview(input: { url: string }): Promise<LinkPreview | null> {
    await new Promise((done) => setTimeout(done, 350));
    return madeUpPreview(input.url);
  }

  async sendMessage(input: SendMessageInput): Promise<MessageRecord> {
    const { accountStore, chat, messages } = this.getChatStore(
      input.accountId,
      input.chatId,
    );

    const kind: MessageKind =
      input.kind ??
      (input.voiceNote ? 'voice' : input.media ? (input.media.kind === 'audio' ? 'document' : input.media.kind) : input.poll ? 'poll' : 'text');

    const trimmedBody = input.body.trim();
    if (kind === 'text' && !trimmedBody) {
      throw new LannerTransportError({
        code: 'VALIDATION',
        message: 'Text message body cannot be empty',
        retryable: false,
      });
    }
    if (kind === 'poll') {
      const validOptions =
        input.poll?.options.map((opt) => opt.trim()).filter(Boolean) ?? [];
      if (!input.poll || !input.poll.question.trim() || validOptions.length < 2) {
        throw new LannerTransportError({
          code: 'VALIDATION',
          message: 'Poll messages require a question and at least 2 options',
          retryable: false,
        });
      }
    }

    if (chat.isBlocked || chat.hasLeft || chat.adminsOnly) {
      throw new LannerTransportError({
        code: 'VALIDATION',
        message: chat.isBlocked
          ? 'This person is blocked'
          : chat.hasLeft
            ? 'You are not in this group'
            : 'Only admins can write in this group',
        retryable: false,
      });
    }

    const once = kind === 'image' ? 'photo' : kind === 'video' || kind === 'voice' ? kind : undefined;
    if (input.viewOnce && (!once || input.forwarded)) {
      throw new LannerTransportError({ code: 'VALIDATION', message: 'Only photos, videos and voice messages can be opened once', retryable: false });
    }

    const createdAt = new Date().toISOString();
    const messageId = input.clientTempId ?? this.nextId('msg');
    const dirSource = trimmedBody || input.poll?.question || input.media?.caption || '';

    const message: MessageRecord = {
      id: messageId,
      chatId: input.chatId,
      accountId: input.accountId,
      senderId: 'me',
      senderName: accountStore.account.displayName,
      senderColor: accountStore.account.accentColor,
      fromMe: true,
      kind,
      body: kind === 'poll' && input.poll ? input.poll.question : trimmedBody,
      dir: detectTextDirection(dirSource),
      status: 'sending',
      replyToMessageId: input.replyToMessageId,
      reactions: [],
      media: input.media
        ? {
            ...clone(input.media),
            mediaId: input.media.mediaId ?? this.nextId('media'),
          }
        : undefined,
      voiceNote: input.voiceNote
        ? {
            ...clone(input.voiceNote),
            mediaId: input.voiceNote.mediaId ?? this.nextId('voice'),
          }
        : undefined,
      poll: input.poll
        ? {
            question: input.poll.question,
            multiSelect: input.poll.multiSelect,
            totalVotes: 0,
            options: input.poll.options.map((label, idx) => ({
              id: `${messageId}-opt-${idx + 1}`,
              label,
              voterIds: [],
              votedByMe: false,
            })),
          }
        : undefined,
      isStarred: false,
      mentions: input.mentions?.length ? clone(input.mentions) : undefined,
      forwarded: input.forwarded,
      viewOnce: input.viewOnce ? once : undefined,
      quoted:
        input.replyToChatId && input.replyToChatId !== input.chatId
          ? clone(
              (input.replyToChatId === STATUS_CHAT ? accountStore.statuses.flatMap((p) => p.posts) : accountStore.messagesByChat[input.replyToChatId])?.find((m) => m.id === input.replyToMessageId),
            )
          : undefined,
      link: input.link ? clone(input.link) : input.linkUrl ? (madeUpPreview(input.linkUrl) ?? undefined) : undefined,
      createdAt,
    };

    messages.push(message);
    if (!input.keepDraft) chat.draftText = undefined;
    let unarchived = false;
    if (chat.isArchived) {
      chat.isArchived = false;
      unarchived = true;
      this.recomputeAccountUnread(accountStore);
    }
    this.refreshChatMeta(chat, messages);

    this.emit({
      type: 'message.created',
      accountId: input.accountId,
      chatId: input.chatId,
      clientTempId: input.clientTempId,
      message: clone(message),
    });
    this.emit({
      type: 'chat.updated',
      accountId: input.accountId,
      chat: toChatSummary(chat),
    });
    if (unarchived) {
      this.emit({
        type: 'account.updated',
        account: clone(accountStore.account),
      });
    }

    // Delivery receipt progression: sending -> sent -> delivered -> read
    // A file takes its time, about 4 MB a second
    const size = message.media?.fullUrl?.startsWith('blob:') ? (message.media.sizeBytes ?? 0) : 0;
    const upload = this.fastTimers ? 0 : Math.min(20_000, size / 4_000);
    for (let at = 120; at < upload; at += 120) {
      this.scheduleTimer(() => {
        if (message.deleted) return;
        this.emit({ type: 'message.progress', accountId: input.accountId, chatId: input.chatId, messageId, progress: Math.min(99, Math.round((at / upload) * 100)) });
      }, at);
    }
    const stepSent = (this.fastTimers ? 15 : 280) + upload;
    const stepDelivered = (this.fastTimers ? 30 : 720) + upload;
    const stepRead = (this.fastTimers ? 45 : 1350) + upload;

    const updateStatus = (status: MessageStatus) => {
      if (message.deleted) {
        return;
      }
      message.status = status;
      if (chat.lastMessage?.id === message.id) {
        chat.lastMessage.status = status;
      }
      this.emit({
        type: 'message.status',
        accountId: input.accountId,
        chatId: input.chatId,
        messageId: message.id,
        status,
      });
    };

    const others = chat.participants.filter((p) => p.id !== 'me');
    const info: MessageInfo = {
      sentAt: message.createdAt,
      people: chat.isGroup ? others.map((p) => ({ id: p.id, name: p.displayName })) : undefined,
    };
    this.receipts.set(message.id, info);
    const tell = (change: () => void) => () => {
      if (message.deleted) return;
      change();
      this.emit({
        type: 'message.info',
        accountId: input.accountId,
        chatId: input.chatId,
        messageId: message.id,
        info: clone(info),
      });
    };
    const now = () => new Date().toISOString();

    this.scheduleTimer(() => {
      if (message.viewOnce && !message.deleted) {
        // Sent: it is gone here as well
        Object.assign(message, { kind: 'text', body: `View-once ${message.viewOnce === 'voice' ? 'voice message' : message.viewOnce}`, media: undefined, voiceNote: undefined, mentions: undefined });
        this.emit({ type: 'message.updated', accountId: input.accountId, chatId: input.chatId, message: clone(message) });
      }
      updateStatus('sent');
    }, stepSent);
    this.scheduleTimer(() => {
      tell(() => {
        info.deliveredAt = info.people ? undefined : now();
        for (const p of info.people ?? []) p.deliveredAt = now();
      })();
      updateStatus('delivered');
    }, stepDelivered);
    // Slow enough to be watched in "Message info", unless an answer comes at once
    const answers = !this.disableAutoReply && Boolean(AUTO_REPLIES[input.chatId]);
    const firstRead = this.fastTimers || (answers && !chat.isGroup) ? stepRead : 6_000 + upload;
    if (!info.people) {
      this.scheduleTimer(() => {
        tell(() => (info.readAt = now()))();
        updateStatus('read');
      }, firstRead);
      if (message.voiceNote) this.scheduleTimer(tell(() => {
        info.playedAt = now();
        this.hear(input.accountId, input.chatId, message.id);
      }), firstRead + 3_000);
    } else {
      // One after the other; in a big group some never do, and the ticks stay grey
      const readers = this.fastTimers ? info.people : info.people.slice(0, 8);
      readers.forEach((p, k) => {
        this.scheduleTimer(() => {
          tell(() => (p.readAt = now()))();
          if (info.people!.every((one) => one.readAt)) updateStatus('read');
        }, firstRead + (this.fastTimers ? 0 : k * 2_500));
      });
      if (readers.length === 0) this.scheduleTimer(() => updateStatus('read'), firstRead);
    }

    // Optional live auto-reply in select 1:1 chats for browser liveliness
    if (!this.disableAutoReply && AUTO_REPLIES[input.chatId]) {
      this.scheduleAutoReply(input.accountId, input.chatId, message.dir);
    }

    return clone(message);
  }

  private scheduleAutoReply(
    accountId: AccountId,
    chatId: ChatId,
    outgoingDir: 'ltr' | 'rtl',
  ): void {
    const replyPool = AUTO_REPLIES[chatId];
    if (!replyPool) return;

    const typingDelay = this.fastTimers ? 55 : 950;
    const replyDelay = this.fastTimers ? 100 : 2250;

    const { accountStore, chat, messages } = this.getChatStore(accountId, chatId);
    const partner = chat.participants.find((p) => p.id !== 'me');
    if (!partner) return;

    this.scheduleTimer(() => {
      chat.presence = 'typing';
      this.emit({
        type: 'typing.changed',
        accountId,
        chatId,
        participantId: partner.id,
        participantName: partner.displayName,
        state: 'typing',
      });
    }, typingDelay);

    this.scheduleTimer(() => {
      const candidates = outgoingDir === 'rtl' ? replyPool.ar : replyPool.en;
      const body = candidates[this.autoReplyIndex % candidates.length] ?? candidates[0];
      this.autoReplyIndex += 1;

      const reply: MessageRecord = {
        id: this.nextId('msg'),
        chatId,
        accountId,
        senderId: partner.id,
        senderName: partner.displayName,
        senderColor: partner.avatarColor,
        fromMe: false,
        kind: 'text',
        body,
        dir: detectTextDirection(body),
        status: 'delivered',
        reactions: [],
        isStarred: false,
        createdAt: new Date().toISOString(),
      };

      messages.push(reply);
      chat.presence = 'online';
      chat.unreadCount += 1;
      this.recomputeAccountUnread(accountStore);
      this.refreshChatMeta(chat, messages);

      this.emit({
        type: 'typing.changed',
        accountId,
        chatId,
        participantId: partner.id,
        participantName: partner.displayName,
        state: 'online',
      });
      this.emit({
        type: 'message.created',
        accountId,
        chatId,
        message: clone(reply),
      });
      this.emit({
        type: 'chat.updated',
        accountId,
        chat: toChatSummary(chat),
      });
      this.emit({
        type: 'account.updated',
        account: clone(accountStore.account),
      });
    }, replyDelay);
  }

  async editMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: string;
    text: string;
    mentions?: Mention[];
  }): Promise<MessageRecord> {
    const { chat, messages } = this.getChatStore(input.accountId, input.chatId);
    const message = messages.find((m) => m.id === input.messageId);
    if (!message) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Message not found: ${input.messageId}`,
        retryable: false,
      });
    }
    if (message.deleted) {
      throw new LannerTransportError({
        code: 'VALIDATION',
        message: 'Cannot edit a deleted message',
        retryable: false,
      });
    }
    const trimmed = input.text.trim();
    if (!trimmed) {
      throw new LannerTransportError({
        code: 'VALIDATION',
        message: 'Edited text cannot be empty',
        retryable: false,
      });
    }

    message.body = trimmed;
    if (message.media) message.media.caption = trimmed;
    message.mentions = input.mentions?.length ? clone(input.mentions) : undefined;
    message.dir = detectTextDirection(trimmed);
    message.editedAt = new Date().toISOString();
    this.refreshChatMeta(chat, messages);

    const updated = clone(message);
    this.emit({
      type: 'message.updated',
      accountId: input.accountId,
      chatId: input.chatId,
      message: updated,
    });
    this.emit({
      type: 'chat.updated',
      accountId: input.accountId,
      chat: toChatSummary(chat),
    });
    return updated;
  }

  async deleteMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: string;
    scope?: 'me' | 'everyone';
  }): Promise<MessageRecord> {
    const { chat, messages } = this.getChatStore(input.accountId, input.chatId);
    const message = messages.find((m) => m.id === input.messageId);
    if (!message) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Message not found: ${input.messageId}`,
        retryable: false,
      });
    }

    const scope = input.scope ?? 'everyone';
    message.deleted = true;
    message.deletedScope = scope;
    message.body = '';
    message.dir = 'ltr';
    message.media = undefined;
    message.voiceNote = undefined;
    message.poll = undefined;
    message.reactions = [];
    message.isStarred = false;
    this.refreshChatMeta(chat, messages);

    const tombstone = clone(message);
    this.emit({
      type: 'message.deleted',
      accountId: input.accountId,
      chatId: input.chatId,
      messageId: message.id,
      scope,
      message: tombstone,
    });
    this.emit({
      type: 'chat.updated',
      accountId: input.accountId,
      chat: toChatSummary(chat),
    });
    return tombstone;
  }

  async toggleReaction(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: string;
    emoji: string;
  }): Promise<MessageRecord> {
    const { accountStore, chat, messages } = this.getChatStore(
      input.accountId,
      input.chatId,
    );
    const message = messages.find((m) => m.id === input.messageId);
    if (!message || message.deleted) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Message not found: ${input.messageId}`,
        retryable: false,
      });
    }

    const existingIndex = message.reactions.findIndex(
      (r) => r.fromMe && r.emoji === input.emoji,
    );
    const had = existingIndex >= 0;
    // One reaction a person: another emoji takes the place of the first
    message.reactions = message.reactions.filter((r) => !r.fromMe);
    if (!had) {
      message.reactions.push({
        emoji: input.emoji,
        senderId: 'me',
        senderName: accountStore.account.displayName,
        fromMe: true,
        updatedAt: new Date().toISOString(),
      });
    }

    this.refreshChatMeta(chat, messages);
    const updated = clone(message);
    this.emit({
      type: 'message.updated',
      accountId: input.accountId,
      chatId: input.chatId,
      message: updated,
    });
    this.emit({
      type: 'chat.updated',
      accountId: input.accountId,
      chat: toChatSummary(chat),
    });
    return updated;
  }

  async starMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: string;
    starred: boolean;
  }): Promise<MessageRecord> {
    const { chat, messages } = this.getChatStore(input.accountId, input.chatId);
    const message = messages.find((m) => m.id === input.messageId);
    if (!message || message.deleted) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Message not found: ${input.messageId}`,
        retryable: false,
      });
    }

    message.isStarred = input.starred;
    this.refreshChatMeta(chat, messages);
    const updated = clone(message);
    this.emit({
      type: 'message.updated',
      accountId: input.accountId,
      chatId: input.chatId,
      message: updated,
    });
    this.emit({
      type: 'chat.updated',
      accountId: input.accountId,
      chat: toChatSummary(chat),
    });
    return updated;
  }

  async votePoll(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: string;
    optionId: string;
  }): Promise<MessageRecord> {
    const { chat, messages } = this.getChatStore(input.accountId, input.chatId);
    const message = messages.find((m) => m.id === input.messageId);
    if (!message || !message.poll || message.deleted) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: `Poll message not found: ${input.messageId}`,
        retryable: false,
      });
    }

    const poll = message.poll;
    const targetOption = poll.options.find((opt) => opt.id === input.optionId);
    if (!targetOption) {
      throw new LannerTransportError({
        code: 'VALIDATION',
        message: `Poll option not found: ${input.optionId}`,
        retryable: false,
      });
    }

    if (poll.multiSelect) {
      if (targetOption.votedByMe) {
        targetOption.votedByMe = false;
        targetOption.voterIds = targetOption.voterIds.filter((id) => id !== 'me');
      } else {
        targetOption.votedByMe = true;
        if (!targetOption.voterIds.includes('me')) {
          targetOption.voterIds.push('me');
        }
      }
    } else {
      const wasVoted = targetOption.votedByMe;
      for (const opt of poll.options) {
        opt.votedByMe = false;
        opt.voterIds = opt.voterIds.filter((id) => id !== 'me');
      }
      if (!wasVoted) {
        targetOption.votedByMe = true;
        targetOption.voterIds.push('me');
      }
    }

    poll.totalVotes = poll.options.reduce((sum, opt) => sum + opt.voterIds.length, 0);

    this.refreshChatMeta(chat, messages);
    const updated = clone(message);
    this.emit({
      type: 'message.updated',
      accountId: input.accountId,
      chatId: input.chatId,
      message: updated,
    });
    this.emit({
      type: 'chat.updated',
      accountId: input.accountId,
      chat: toChatSummary(chat),
    });
    return updated;
  }

  // --- Search (Account-Scoped, English + Arabic) ---

  async searchMessages(input: {
    accountId: AccountId;
    query: string;
    chatId?: ChatId;
    kind?: MessageKind;
    limit?: number;
  }): Promise<{ items: SearchHit[]; tookMs: number }> {
    const started = performance.now();
    const accountStore = this.getAccountStore(input.accountId);
    const rawQuery = input.query.trim();
    if (!rawQuery) {
      return { items: [], tookMs: 0 };
    }

    const normalizedTokens = normalizeSearchText(rawQuery)
      .split(/\s+/)
      .filter(Boolean);
    if (normalizedTokens.length === 0) {
      return { items: [], tookMs: 0 };
    }

    const targetChatIds = input.chatId
      ? [input.chatId]
      : Object.keys(accountStore.chats);

    const hits: SearchHit[] = [];

    for (const chatId of targetChatIds) {
      const chat = accountStore.chats[chatId];
      if (!chat) continue;
      const messages = accountStore.messagesByChat[chatId] ?? [];

      for (const msg of messages) {
        if (msg.deleted) continue;
        if (input.kind && msg.kind !== input.kind) continue;

        const searchablePieces = [
          msg.body,
          msg.media?.caption ?? '',
          msg.media?.fileName ?? '',
          msg.poll?.question ?? '',
          ...(msg.poll?.options.map((o) => o.label) ?? []),
        ].filter(Boolean);

        const combined = searchablePieces.join(' — ');
        if (!combined) continue;

        const normalizedHaystack = normalizeSearchText(combined);
        const matchesAll = normalizedTokens.every((token) =>
          normalizedHaystack.includes(token),
        );

        if (matchesAll) {
          const snippetSource = msg.body || msg.poll?.question || msg.media?.caption || combined;
          hits.push({
            messageId: msg.id,
            chatId: msg.chatId,
            chatTitle: chat.title,
            senderName: msg.senderName,
            fromMe: msg.fromMe,
            kind: msg.kind,
            snippet: buildSnippet(snippetSource, rawQuery),
            dir: detectTextDirection(snippetSource),
            createdAt: msg.createdAt,
          });
        }
      }
    }

    hits.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const limit = input.limit ?? 50;
    const tookMs = Math.max(1, Math.round(performance.now() - started));

    return {
      items: hits.slice(0, limit),
      tookMs,
    };
  }

  // --- Media ---

  async listMedia(input: {
    accountId: AccountId;
    chatId: ChatId;
    category?: 'media' | 'documents' | 'links';
  }): Promise<{ items: MediaItem[] }> {
    const { messages } = this.getChatStore(input.accountId, input.chatId);
    const items: MediaItem[] = [];

    for (const msg of messages) {
      if (msg.deleted) continue;

      // A sticker is not something that was shared: it stays out of the gallery
      if (msg.media && msg.media.kind !== 'sticker') {
        const isDoc = msg.media.kind === 'document';
        const category = isDoc ? 'documents' : 'media';
        if (!input.category || input.category === category) {
          items.push({
            mediaId: msg.media.mediaId,
            messageId: msg.id,
            chatId: msg.chatId,
            category,
            kind: msg.media.kind,
            mimeType: msg.media.mimeType,
            fileName: msg.media.fileName,
            url: msg.media.fullUrl ?? msg.media.thumbUrl,
            thumbUrl: msg.media.thumbUrl ?? (msg.media.kind === 'video' ? undefined : msg.media.fullUrl),
            caption: msg.media.caption ?? (msg.body || undefined),
            sizeBytes: msg.media.sizeBytes,
            width: msg.media.width,
            height: msg.media.height,
            durationMs: msg.media.durationMs,
            gif: msg.media.gif,
            round: msg.media.round,
            senderName: msg.senderName,
            createdAt: msg.createdAt,
          });
        }
      }

      if (msg.voiceNote && (!input.category || input.category === 'documents')) {
        items.push({
          mediaId: msg.voiceNote.mediaId,
          messageId: msg.id,
          chatId: msg.chatId,
          category: 'documents',
          kind: 'audio',
          mimeType: msg.voiceNote.mimeType,
          fileName: `${msg.voiceNote.mediaId}.ogg`,
          url: msg.voiceNote.url,
          durationMs: msg.voiceNote.durationMs,
          senderName: msg.senderName,
          createdAt: msg.createdAt,
        });
      }

      if (msg.body && (!input.category || input.category === 'links')) {
        const urls = msg.body.match(URL_REGEX);
        if (urls) {
          for (let i = 0; i < urls.length; i++) {
            const url = urls[i];
            items.push({
              mediaId: `link-${msg.id}-${i}`,
              messageId: msg.id,
              chatId: msg.chatId,
              category: 'links',
              kind: 'link',
              url,
              caption: msg.body,
              senderName: msg.senderName,
              createdAt: msg.createdAt,
            });
          }
        }
      }
    }

    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return { items };
  }

  // --- Backups & Exports ---

  async listBackups(input?: { accountId?: AccountId }): Promise<BackupInfo[]> {
    if (input?.accountId) {
      const store = this.getAccountStore(input.accountId);
      return clone(store.backups);
    }

    const all: BackupInfo[] = [];
    for (const id of this.state.accountOrder) {
      const store = this.state.accountsById[id];
      if (store) {
        all.push(...store.backups);
      }
    }
    all.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return clone(all);
  }

  async createBackup(input: {
    accountId: AccountId;
    encrypted?: boolean;
    includesMedia?: boolean;
    passphrase?: string;
  }): Promise<BackupInfo> {
    const accountStore = this.getAccountStore(input.accountId);
    const encrypted = input.encrypted ?? Boolean(input.passphrase);
    const includesMedia = input.includesMedia ?? true;
    const jobId = this.nextId('job-bkp');
    const stepDelay = this.fastTimers ? 10 : 260;

    const steps: Array<{
      progress: number;
      phase: 'snapshotting' | 'encrypting' | 'verifying' | 'done';
    }> = [
      { progress: 0, phase: 'snapshotting' },
      { progress: 25, phase: 'snapshotting' },
      { progress: 60, phase: encrypted ? 'encrypting' : 'snapshotting' },
      { progress: 90, phase: 'verifying' },
      { progress: 100, phase: 'done' },
    ];

    for (const step of steps) {
      this.emit({
        type: 'backup.progress',
        accountId: input.accountId,
        jobId,
        phase: step.phase,
        progress: step.progress,
      });
      if (step.progress < 100) {
        await this.delay(stepDelay);
      }
    }

    const messageCount = Object.values(accountStore.messagesByChat).reduce(
      (sum, list) => sum + list.length,
      0,
    );
    const mediaCount = Object.values(accountStore.messagesByChat).reduce(
      (sum, list) => sum + list.filter((m) => Boolean(m.media || m.voiceNote)).length,
      0,
    );
    const chatCount = Object.keys(accountStore.chats).length;
    const createdAt = new Date().toISOString();
    const slug = accountStore.account.label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const dateStamp = createdAt.slice(0, 10);
    const ext = encrypted ? 'lannerbak.enc' : 'lannerbak';

    const backup: BackupInfo = {
      id: this.nextId('bkp'),
      accountId: input.accountId,
      accountName: accountStore.account.label,
      filePath: `~/Lanner/backups/${slug}-${dateStamp}-${this.idCounter}.${ext}`,
      sizeBytes: 3_200_000 + messageCount * 1420 + (includesMedia ? mediaCount * 580_000 : 0),
      messageCount,
      mediaCount: includesMedia ? mediaCount : 0,
      chatCount,
      encrypted,
      includesMedia,
      sha256: computeDeterministicHex(
        `${input.accountId}:${createdAt}:${messageCount}:${encrypted}`,
      ),
      createdAt,
    };

    accountStore.backups.unshift(backup);

    this.emit({
      type: 'backup.completed',
      accountId: input.accountId,
      jobId,
      backup: clone(backup),
    });

    return clone(backup);
  }

  async exportChat(input: {
    accountId: AccountId;
    chatId: ChatId;
    format: 'json' | 'html';
    includeMedia?: boolean;
  }): Promise<ExportResult> {
    const { accountStore, chat, messages } = this.getChatStore(
      input.accountId,
      input.chatId,
    );
    const createdAt = new Date().toISOString();
    const safeTitle = chat.title
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06ff]+/gi, '-')
      .replace(/^-|-$/g, '') || chat.id;
    const fileName = `lanner-${safeTitle}-${createdAt.slice(0, 10)}.${input.format}`;
    const outputPath = `~/Lanner/exports/${fileName}`;

    const includeMedia = input.includeMedia ?? true;
    let exportContent: string;

    if (input.format === 'json') {
      const exportedMessages = includeMedia
        ? messages
        : messages.map((m) => {
            const copy = clone(m);
            delete copy.media;
            delete copy.voiceNote;
            return copy;
          });
      exportContent = JSON.stringify(
        {
          schemaVersion: 1,
          exportedAt: createdAt,
          account: {
            id: accountStore.account.id,
            label: accountStore.account.label,
            displayName: accountStore.account.displayName,
            phoneNumber: accountStore.account.phoneNumber,
          },
          chat: {
            id: chat.id,
            title: chat.title,
            isGroup: chat.isGroup,
            participants: chat.participants,
          },
          includeMedia,
          messageCount: exportedMessages.length,
          messages: exportedMessages,
        },
        null,
        2,
      );
    } else {
      const renderedMessages = messages
        .map((m) => {
          const roleClass = m.fromMe ? 'out' : 'in';
          const sender = escapeHtml(m.senderName ?? (m.fromMe ? 'You' : chat.title));
          const textContent = m.body || m.media?.caption || '';
          const bodyHtml = m.deleted
            ? '<em class="deleted">This message was deleted</em>'
            : m.poll
              ? `<div class="poll"><strong>${escapeHtml(m.poll.question)}</strong><ul>${m.poll.options
                  .map(
                    (opt) =>
                      `<li>${escapeHtml(opt.label)} (${opt.voterIds.length} votes)</li>`,
                  )
                  .join('')}</ul></div>`
              : m.voiceNote
                ? includeMedia
                  ? `<div class="voice">Voice note (${Math.round(m.voiceNote.durationMs / 1000)}s)</div>`
                  : '<div class="voice">[Voice note omitted]</div>'
                : textContent
                  ? `<p>${escapeHtml(textContent)}</p>`
                  : '';
          const mediaHtml =
            !m.deleted && m.media && includeMedia
              ? `<div class="media-ref">[Attachment: ${escapeHtml(m.media.fileName ?? m.media.mediaId)}]</div>`
              : '';
          return `
      <article class="msg ${roleClass}" dir="${m.dir}">
        <header><span class="sender">${sender}</span><time>${escapeHtml(m.createdAt)}</time></header>
        ${mediaHtml}
        ${bodyHtml}
      </article>`;
        })
        .join('\n');

      exportContent = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Lanner Export — ${escapeHtml(chat.title)}</title>
  <style>
    body { margin: 0; padding: 32px 16px; background: #111110; color: #f5f3ee; font-family: system-ui, -apple-system, sans-serif; }
    main { max-width: 760px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .meta { color: #a8a49c; font-size: 13px; margin-bottom: 24px; }
    .msg { padding: 12px 16px; border-radius: 14px; margin-bottom: 10px; border: 1px solid rgba(255,255,255,0.08); background: #21211e; }
    .msg.out { background: #162922; border-color: rgba(52,211,153,0.22); }
    .msg header { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; color: #a8a49c; margin-bottom: 6px; }
    .msg p { margin: 0; line-height: 1.55; white-space: pre-wrap; }
    .deleted { color: #75716a; }
    .media-ref, .voice { font-size: 13px; color: #34d399; margin-bottom: 4px; }
    time { font-variant-numeric: tabular-nums; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(chat.title)}</h1>
    <p class="meta">Exported from Lanner (${escapeHtml(accountStore.account.label)}) • ${messages.length} messages • ${escapeHtml(createdAt)}</p>
    ${renderedMessages}
  </main>
</body>
</html>`;
    }

    const sizeBytes = new TextEncoder().encode(exportContent).byteLength;

    return {
      outputPath,
      fileName,
      format: input.format,
      messageCount: messages.length,
      sizeBytes,
      exportContent,
      createdAt,
    };
  }

  // --- Updater ---

  async getUpdateState(): Promise<UpdateState> {
    return clone(this.updateState);
  }

  async checkForUpdates(): Promise<UpdateInfo | null> {
    this.updateState.lastCheckedAt = new Date().toISOString();

    if (
      this.updateState.availableUpdate &&
      this.updateState.currentVersion !== this.updateState.availableUpdate.version
    ) {
      if (
        this.updateState.phase === 'idle' ||
        this.updateState.phase === 'checking' ||
        this.updateState.phase === 'error'
      ) {
        this.updateState.phase = 'available';
        this.updateState.error = undefined;
      }
      if (this.updateState.phase === 'available') {
        this.emit({
          type: 'update.available',
          update: clone(this.updateState.availableUpdate),
        });
      }
      return clone(this.updateState.availableUpdate);
    }

    this.updateState.phase = 'up-to-date';
    this.updateState.error = undefined;
    return null;
  }

  async downloadUpdate(): Promise<UpdateState> {
    const update = this.updateState.availableUpdate;
    if (!update) {
      throw new LannerTransportError({
        code: 'NOT_FOUND',
        message: 'No available update to download',
        retryable: false,
      });
    }

    const stepDelay = this.fastTimers ? 10 : 220;
    const totalBytes = update.assetSizeBytes;
    const downloadPercents = [0, 22, 48, 76, 100];

    for (const pct of downloadPercents) {
      const bytesDownloaded = Math.round((totalBytes * pct) / 100);
      this.updateState = {
        ...this.updateState,
        phase: 'downloading',
        progress: pct,
        bytesDownloaded,
        totalBytes,
      };
      this.emit({
        type: 'update.progress',
        version: update.version,
        phase: 'downloading',
        progress: pct,
        bytesDownloaded,
        totalBytes,
      });
      await this.delay(stepDelay);
    }

    // Verify SHA-256 + Ed25519 signature
    this.updateState = {
      ...this.updateState,
      phase: 'verifying',
      progress: 100,
      bytesDownloaded: totalBytes,
      totalBytes,
    };
    this.emit({
      type: 'update.progress',
      version: update.version,
      phase: 'verifying',
      progress: 100,
      bytesDownloaded: totalBytes,
      totalBytes,
    });

    await this.delay(stepDelay);

    this.updateState = {
      ...this.updateState,
      phase: 'ready',
      progress: 100,
      bytesDownloaded: totalBytes,
      totalBytes,
    };
    this.emit({
      type: 'update.progress',
      version: update.version,
      phase: 'ready',
      progress: 100,
      bytesDownloaded: totalBytes,
      totalBytes,
    });

    return clone(this.updateState);
  }

  async applyUpdate(): Promise<UpdateState> {
    const update = this.updateState.availableUpdate;
    if (!update) {
      throw new LannerTransportError({
        code: 'CONFLICT',
        message: 'No update ready to apply',
        retryable: false,
      });
    }

    const stepDelay = this.fastTimers ? 15 : 420;
    const totalBytes = update.assetSizeBytes;

    this.updateState = {
      ...this.updateState,
      phase: 'restarting',
      progress: 100,
      bytesDownloaded: totalBytes,
      totalBytes,
    };
    this.emit({
      type: 'update.progress',
      version: update.version,
      phase: 'restarting',
      progress: 100,
      bytesDownloaded: totalBytes,
      totalBytes,
    });

    await this.delay(stepDelay);

    this.updateState = {
      currentVersion: update.version,
      channel: update.channel,
      phase: 'up-to-date',
      availableUpdate: null,
      progress: 100,
      bytesDownloaded: totalBytes,
      totalBytes,
      lastCheckedAt: new Date().toISOString(),
    };
    this.emit({
      type: 'update.progress',
      version: update.version,
      phase: 'up-to-date',
      progress: 100,
      bytesDownloaded: totalBytes,
      totalBytes,
    });

    return clone(this.updateState);
  }
}
