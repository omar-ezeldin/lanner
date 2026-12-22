import type { Drawing } from '@/lib/marks';
import { create } from 'zustand';
import {
  createTransport,
  type AccountId,
  type AccountSummary,
  type BackupInfo,
  type BackupProgressState,
  type ChatDetails,
  type ClipChoice,
  type GifPage,
  type Contact,
  type ChatFilter,
  type ChatId,
  type ChatSummary,
  type ExportResult,
  type MediaItem,
  type MessageId,
  type MessageRecord,
  type OutboundPresenceState,
  type SearchHit,
  type SendMessageInput,
  type Transport,
  type TransportEvent,
  type Unsubscribe,
  type UpdateInfo,
  type UpdateState,
} from '@/transport';
import { playReveal, prefersReducedMotion } from '@/motion/springs';

export type ThemeMode = 'obsidian' | 'alabaster';
export type RightDrawerTab = null | 'info' | 'media' | 'backup';
export type ComposerMode = 'idle' | 'reply' | 'edit' | 'voice';
export type VoiceSpeed = 1 | 1.5 | 2;
export const VOICE_SPEEDS: readonly VoiceSpeed[] = [1, 1.5, 2];

export type OutgoingMessage = Omit<SendMessageInput, 'accountId' | 'chatId' | 'clientTempId'>;

/** Somebody to send to: a chat, or a contact there is no chat with yet. */
export interface Recipient {
  id: string;
  title: string;
  avatarUrl?: string;
  isGroup?: boolean;
  isSelfChat?: boolean;
  /** Set when the chat has to be started first. */
  contactId?: string;
}

/** A photo from a chat that is being drawn on, to be sent as a new one. */
export interface PhotoToEdit {
  mediaId: string;
  chatId: ChatId;
  url: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  drawing?: Drawing;
}

export function photoToEdit(item: MediaItem): PhotoToEdit {
  return {
    mediaId: item.mediaId,
    chatId: item.chatId,
    url: item.url ?? item.thumbUrl ?? '',
    mimeType: item.mimeType ?? 'image/jpeg',
    fileName: item.fileName ?? 'photo.jpg',
    sizeBytes: item.sizeBytes ?? 0,
  };
}

export interface ComposerState {
  mode: ComposerMode;
  targetMessage: MessageRecord | null;
  draftByChat: Record<string, string>;
}

export interface VoicePlaybackState {
  activeMessageId: string | null;
  isPlaying: boolean;
  progress: number;
  speed: VoiceSpeed;
}

export interface TypingIndicator {
  participantName?: string;
  state: 'typing' | 'recording';
}

/** A short message with a way back. A new one takes the place of the old one. */
export interface Notice {
  id: number;
  text: string;
  undo?: () => void;
}

export interface LannerState {
  initialized: boolean;
  accounts: AccountSummary[];
  activeAccountId: AccountId | null;
  chats: ChatSummary[];
  activeChatId: ChatId | null;
  chatFilter: ChatFilter;
  chatSearchQuery: string;
  messagesByChat: Record<ChatId, MessageRecord[]>;
  chatDetailsById: Record<ChatId, ChatDetails>;
  mediaByChat: Record<ChatId, MediaItem[]>;
  typingByChat: Record<ChatId, TypingIndicator | null>;
  backups: BackupInfo[];
  backupProgress: BackupProgressState | null;
  lastExportResult: ExportResult | null;
  updateState: UpdateState;
  theme: ThemeMode;
  slowMo: boolean;
  rightDrawer: RightDrawerTab;
  commandPaletteOpen: boolean;
  backupModalOpen: boolean;
  updateModalOpen: boolean;
  lightboxMediaId: string | null;
  /** The chat list is folded away. */
  listHidden: boolean;
  notice: Notice | null;
  editingPhoto: PhotoToEdit | null;
  forwarding: MessageRecord[] | null;
  composer: ComposerState;
  voicePlayback: VoicePlaybackState;

  // Actions
  initialize: (transport?: Transport) => Promise<void>;
  switchAccount: (accountId: AccountId) => Promise<void>;
  selectChat: (chatId: ChatId) => Promise<void>;
  setChatFilter: (filter: ChatFilter) => Promise<void>;
  setChatSearchQuery: (query: string) => void;
  searchMessages: (query: string, chatId?: ChatId) => Promise<SearchHit[]>;

  sendMessage: (
    body: string,
    options?: Partial<
      Pick<SendMessageInput, 'kind' | 'media' | 'voiceNote' | 'poll' | 'replyToMessageId'>
    > & {
      /** What is typed stays in the box: a sticker goes out beside it. */
      keepDraft?: boolean;
    },
  ) => Promise<MessageRecord | null>;
  editMessage: (
    chatId: ChatId,
    messageId: MessageId,
    text: string,
  ) => Promise<MessageRecord | null>;
  deleteMessage: (
    chatId: ChatId,
    messageId: MessageId,
    scope?: 'me' | 'everyone',
  ) => Promise<void>;
  toggleReaction: (chatId: ChatId, messageId: MessageId, emoji: string) => Promise<void>;
  starMessage: (chatId: ChatId, messageId: MessageId, starred: boolean) => Promise<void>;
  votePoll: (chatId: ChatId, messageId: MessageId, optionId: string) => Promise<void>;

  setEditingPhoto: (photo: PhotoToEdit | null) => void;
  setForwarding: (messages: MessageRecord[] | null) => void;
  /** All chats that can be written to, then the people without one. */
  listRecipients: () => Promise<Recipient[]>;
  /** Sends to other chats than the open one. Drafts stay as they are. */
  sendToChats: (to: Recipient[], messages: OutgoingMessage[]) => Promise<void>;
  forwardMessages: (messages: MessageRecord[], to: Recipient[]) => Promise<void>;
  listContacts: () => Promise<Contact[]>;
  listStickers: () => Promise<ClipChoice[]>;
  searchGifs: (query?: string, cursor?: string) => Promise<GifPage>;
  hasGifKey: () => Promise<boolean>;
  setGifKey: (key: string | null) => Promise<void>;
  /** Opens the chat with one person and gives its id, or null when the account was changed meanwhile. */
  startChat: (who: { contactId?: string; phoneNumber?: string }) => Promise<ChatId | null>;
  togglePin: (chatId: ChatId) => Promise<void>;
  toggleArchive: (chatId: ChatId) => Promise<void>;
  toggleMute: (chatId: ChatId) => Promise<void>;
  markChatRead: (chatId: ChatId) => Promise<void>;

  setComposerMode: (mode: ComposerMode, targetMessage?: MessageRecord | null) => void;
  clearComposerTarget: () => void;
  setDraft: (chatId: ChatId, text: string) => void;
  sendPresence: (chatId: ChatId, state: OutboundPresenceState) => Promise<void>;

  setTheme: (theme: ThemeMode) => void;
  /** `origin`: where the circle of the new theme opens, or closes on the way back. */
  toggleTheme: (origin?: { x: number; y: number }) => void;
  setListHidden: (hidden: boolean) => void;
  showNotice: (text: string, undo?: () => void) => void;
  hideNotice: () => void;
  setSlowMo: (slowMo: boolean) => void;
  toggleSlowMo: () => void;
  setRightDrawer: (drawer: RightDrawerTab) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setBackupModalOpen: (open: boolean) => void;
  setUpdateModalOpen: (open: boolean) => void;
  setLightboxMediaId: (mediaId: string | null) => void;

  playVoiceNote: (messageId: string) => void;
  pauseVoiceNote: () => void;
  toggleVoicePlayback: (messageId: string) => void;
  seekVoiceNote: (progress: number) => void;
  setVoiceSpeed: (speed: VoiceSpeed) => void;
  cycleVoiceSpeed: () => void;

  refreshBackups: () => Promise<void>;
  createBackup: (options?: {
    encrypted?: boolean;
    includesMedia?: boolean;
    passphrase?: string;
  }) => Promise<BackupInfo | null>;
  exportChat: (
    chatId: ChatId,
    format: 'json' | 'html',
    includeMedia?: boolean,
  ) => Promise<ExportResult | null>;

  checkForUpdates: () => Promise<UpdateInfo | null>;
  downloadUpdate: () => Promise<void>;
  applyUpdate: () => Promise<void>;
}

const DEFAULT_UPDATE_STATE: UpdateState = {
  currentVersion: '0.2.0-canary.3',
  channel: 'canary',
  phase: 'idle',
  availableUpdate: null,
  progress: 0,
  bytesDownloaded: 0,
  totalBytes: 0,
};

function createInitialDataState() {
  return {
    initialized: false,
    accounts: [] as AccountSummary[],
    activeAccountId: null as AccountId | null,
    chats: [] as ChatSummary[],
    activeChatId: null as ChatId | null,
    chatFilter: 'all' as ChatFilter,
    chatSearchQuery: '',
    messagesByChat: {} as Record<ChatId, MessageRecord[]>,
    chatDetailsById: {} as Record<ChatId, ChatDetails>,
    mediaByChat: {} as Record<ChatId, MediaItem[]>,
    typingByChat: {} as Record<ChatId, TypingIndicator | null>,
    backups: [] as BackupInfo[],
    backupProgress: null as BackupProgressState | null,
    lastExportResult: null as ExportResult | null,
    updateState: { ...DEFAULT_UPDATE_STATE },
    theme: 'obsidian' as ThemeMode,
    slowMo: false,
    rightDrawer: null as RightDrawerTab,
    commandPaletteOpen: false,
    backupModalOpen: false,
    updateModalOpen: false,
    lightboxMediaId: null as string | null,
    listHidden: false,
    editingPhoto: null as PhotoToEdit | null,
    forwarding: null as MessageRecord[] | null,
    notice: null as Notice | null,
    composer: {
      mode: 'idle' as ComposerMode,
      targetMessage: null as MessageRecord | null,
      draftByChat: {} as Record<string, string>,
    },
    voicePlayback: {
      activeMessageId: null as string | null,
      isPlaying: false,
      progress: 0,
      speed: 1 as VoiceSpeed,
    },
  };
}

const URL_TEST_REGEX = /https?:\/\/[^\s<>)"']+/i;

let activeTransport: Transport | null = null;
let activeUnsubscribe: Unsubscribe | null = null;
let initInFlight: Promise<void> | null = null;
let initSeq = 0;
let accountSwitchSeq = 0;
let filterSeq = 0;
let chatLoadSeq = 0;
const draftsByAccount = new Map<AccountId, Record<string, string>>();
const savedDraftBeforeEdit = new Map<string, string | undefined>();

/**
 * Drafts are saved once typing pauses, not on every letter. Each save comes
 * back as a `chat.updated` event that replaces the chat in the store, so saving
 * per keystroke re-rendered the shell and the message list per keystroke.
 */
export const DRAFT_SAVE_DELAY_MS = 400;

interface PendingDraftSave {
  accountId: AccountId;
  chatId: ChatId;
  text: string;
  timer: ReturnType<typeof setTimeout>;
}

let pendingDraftSave: PendingDraftSave | null = null;

function takePendingDraftSave(): PendingDraftSave | null {
  const pending = pendingDraftSave;
  if (pending) {
    clearTimeout(pending.timer);
    pendingDraftSave = null;
  }
  return pending;
}

function flushDraftSave(): void {
  const pending = takePendingDraftSave();
  if (!pending || !activeTransport) return;
  const { accountId, chatId, text } = pending;
  void activeTransport.saveDraft({ accountId, chatId, text }).catch(() => {});
}

function scheduleDraftSave(
  accountId: AccountId,
  chatId: ChatId,
  text: string,
): void {
  if (
    pendingDraftSave &&
    (pendingDraftSave.accountId !== accountId ||
      pendingDraftSave.chatId !== chatId)
  ) {
    flushDraftSave();
  } else {
    takePendingDraftSave();
  }
  pendingDraftSave = {
    accountId,
    chatId,
    text,
    timer: setTimeout(flushDraftSave, DRAFT_SAVE_DELAY_MS),
  };
}

// Closing the window must not lose the last few letters
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushDraftSave);
}

/** How long a deleted message can still be taken back. */
export const DELETE_UNDO_MS = 6000;

interface PendingDelete {
  accountId: AccountId;
  chatId: ChatId;
  original: MessageRecord;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Deleted on screen, not told to WhatsApp yet: "delete for everyone" can't be
 * taken back once it is sent, so undo has to come before it.
 */
const pendingDeletes = new Map<MessageId, PendingDelete>();

async function commitDelete(messageId: MessageId): Promise<void> {
  const pending = pendingDeletes.get(messageId);
  if (!pending || !activeTransport) return;
  clearTimeout(pending.timer);
  pendingDeletes.delete(messageId);
  await activeTransport.deleteMessage({
    accountId: pending.accountId,
    chatId: pending.chatId,
    messageId,
    scope: 'everyone',
  });
}

function commitAllDeletes(): void {
  for (const id of [...pendingDeletes.keys()]) void commitDelete(id).catch(() => {});
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', commitAllDeletes);
}

let noticeSeq = 0;

function editDraftKey(accountId: AccountId, chatId: ChatId): string {
  return `${accountId}:${chatId}`;
}

function restoreSavedEditDraft(
  accountId: AccountId | null,
  chatId: ChatId,
  drafts: Record<string, string>,
): Record<string, string> {
  if (!accountId) {
    return drafts;
  }
  const key = editDraftKey(accountId, chatId);
  if (!savedDraftBeforeEdit.has(key)) {
    return drafts;
  }
  const saved = savedDraftBeforeEdit.get(key);
  savedDraftBeforeEdit.delete(key);
  const next = { ...drafts };
  if (saved) {
    next[chatId] = saved;
  } else {
    delete next[chatId];
  }
  return next;
}

/**
 * Changes the theme as one picture of the whole window: dark opens as a circle
 * from the button that was pressed, light is what's left when it closes again.
 */
function switchThemeOnDocument(
  theme: ThemeMode,
  origin?: { x: number; y: number },
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const change = () => {
    root.dataset.switchingTheme = '';
    applyThemeToDocument(theme);
    // Read a style so the new colours land while transitions are still off
    void getComputedStyle(root).backgroundColor;
    setTimeout(() => delete root.dataset.switchingTheme, 60);
  };
  if (
    typeof document.startViewTransition !== 'function' ||
    prefersReducedMotion()
  ) {
    change();
    return;
  }
  const back = theme === 'obsidian';
  root.toggleAttribute('data-theme-back', back);
  const transition = document.startViewTransition(change);
  transition.ready
    .then(() => {
      const x = origin?.x ?? 0;
      const y = origin?.y ?? window.innerHeight;
      const reach = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      const small = `circle(0px at ${x}px ${y}px)`;
      const large = `circle(${reach}px at ${x}px ${y}px)`;
      playReveal(root, back ? [large, small] : [small, large], back, useLannerStore.getState().slowMo);
    })
    // Switching again before it is done skips the first one, which is fine
    .catch(() => {});
  transition.finished.catch(() => {});
}

function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle('dark', theme === 'obsidian');
}

function matchesChatFilter(chat: ChatSummary, filter: ChatFilter): boolean {
  switch (filter) {
    case 'archived':
      return chat.isArchived;
    case 'unread':
      return !chat.isArchived && chat.unreadCount > 0;
    case 'groups':
      return !chat.isArchived && chat.isGroup;
    case 'pinned':
      return !chat.isArchived && chat.isPinned;
    case 'all':
    default:
      return !chat.isArchived;
  }
}

function sortChats(chats: ChatSummary[]): ChatSummary[] {
  return chats.slice().sort((a, b) => {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
  });
}

function ensureTransport(): Transport {
  if (!activeTransport) {
    activeTransport = createTransport();
  }
  return activeTransport;
}

export const useLannerStore = create<LannerState>((set, get) => {
  const handleTransportEvent = (event: TransportEvent): void => {
    const state = get();

    switch (event.type) {
      case 'account.connection': {
        set((prev) => ({
          accounts: prev.accounts.map((acc) =>
            acc.id === event.accountId
              ? { ...acc, connectionState: event.state }
              : acc,
          ),
        }));
        return;
      }

      case 'account.updated': {
        set((prev) => ({
          accounts: prev.accounts.map((acc) =>
            acc.id === event.account.id ? event.account : acc,
          ),
        }));
        return;
      }

      case 'chat.updated': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set((prev) => {
          const shouldInclude = matchesChatFilter(event.chat, prev.chatFilter);
          const filtered = prev.chats.filter((c) => c.id !== event.chat.id);
          const nextChats = shouldInclude
            ? sortChats([...filtered, event.chat])
            : filtered;

          const existingDetail = prev.chatDetailsById[event.chat.id];
          const nextDetails = existingDetail
            ? {
                ...prev.chatDetailsById,
                [event.chat.id]: { ...existingDetail, ...event.chat },
              }
            : prev.chatDetailsById;

          return {
            chats: nextChats,
            chatDetailsById: nextDetails,
          };
        });
        return;
      }

      case 'typing.changed': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set((prev) => ({
          typingByChat: {
            ...prev.typingByChat,
            [event.chatId]:
              event.state === 'typing' || event.state === 'recording'
                ? {
                    participantName: event.participantName,
                    state: event.state,
                  }
                : null,
          },
        }));
        return;
      }

      case 'message.created': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set((prev) => {
          const current = prev.messagesByChat[event.chatId];
          if (!current) {
            return prev;
          }
          if (current.some((m) => m.id === event.message.id)) {
            return prev;
          }
          return {
            messagesByChat: {
              ...prev.messagesByChat,
              [event.chatId]: [...current, event.message],
            },
          };
        });

        if (!event.message.fromMe && event.chatId === state.activeChatId) {
          const transport = activeTransport;
          if (transport) {
            void transport
              .markRead({ accountId: event.accountId, chatId: event.chatId })
              .catch(() => {});
          }
        }

        if (
          !event.message.fromMe &&
          (event.message.media ||
            event.message.voiceNote ||
            URL_TEST_REGEX.test(event.message.body))
        ) {
          const transport = activeTransport;
          if (transport) {
            void refreshChatMetaAndMedia(transport, event.accountId, event.chatId);
          }
        }
        return;
      }

      case 'message.updated': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set((prev) => {
          const current = prev.messagesByChat[event.chatId];
          if (!current) {
            return prev;
          }
          return {
            messagesByChat: {
              ...prev.messagesByChat,
              [event.chatId]: current.map((m) =>
                m.id === event.message.id ? event.message : m,
              ),
            },
          };
        });
        return;
      }

      case 'message.deleted': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set((prev) => {
          const current = prev.messagesByChat[event.chatId];
          if (!current) {
            return prev;
          }
          return {
            messagesByChat: {
              ...prev.messagesByChat,
              [event.chatId]: current.map((m) =>
                m.id === event.messageId ? event.message : m,
              ),
            },
          };
        });
        return;
      }

      case 'message.status': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set((prev) => {
          const current = prev.messagesByChat[event.chatId];
          const nextMessagesByChat = current
            ? {
                ...prev.messagesByChat,
                [event.chatId]: current.map((m) =>
                  m.id === event.messageId ? { ...m, status: event.status } : m,
                ),
              }
            : prev.messagesByChat;

          let chatsChanged = false;
          const nextChats = prev.chats.map((chat) => {
            if (chat.id === event.chatId && chat.lastMessage?.id === event.messageId) {
              chatsChanged = true;
              return {
                ...chat,
                lastMessage: { ...chat.lastMessage, status: event.status },
              };
            }
            return chat;
          });

          const existingDetail = prev.chatDetailsById[event.chatId];
          const detailMatches = existingDetail?.lastMessage?.id === event.messageId;
          const nextDetails = detailMatches
            ? {
                ...prev.chatDetailsById,
                [event.chatId]: {
                  ...existingDetail,
                  lastMessage: {
                    ...existingDetail.lastMessage!,
                    status: event.status,
                  },
                },
              }
            : prev.chatDetailsById;

          if (!current && !chatsChanged && !detailMatches) {
            return prev;
          }

          return {
            messagesByChat: nextMessagesByChat,
            chats: chatsChanged ? nextChats : prev.chats,
            chatDetailsById: nextDetails,
          };
        });
        return;
      }

      case 'backup.progress': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set({
          backupProgress: {
            accountId: event.accountId,
            jobId: event.jobId,
            phase: event.phase,
            progress: event.progress,
            error: event.error,
          },
        });
        return;
      }

      case 'backup.completed': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set((prev) => {
          const withoutDup = prev.backups.filter((b) => b.id !== event.backup.id);
          return {
            backups: [event.backup, ...withoutDup],
            backupProgress: {
              accountId: event.accountId,
              jobId: event.jobId,
              phase: 'done',
              progress: 100,
            },
          };
        });
        return;
      }

      case 'update.available': {
        set((prev) => {
          const keepPhase =
            prev.updateState.availableUpdate?.version === event.update.version &&
            (prev.updateState.phase === 'downloading' ||
              prev.updateState.phase === 'verifying' ||
              prev.updateState.phase === 'ready' ||
              prev.updateState.phase === 'restarting');
          return {
            updateState: {
              ...prev.updateState,
              phase: keepPhase ? prev.updateState.phase : 'available',
              availableUpdate: event.update,
              totalBytes: event.update.assetSizeBytes,
              error: undefined,
            },
          };
        });
        return;
      }

      case 'update.progress': {
        set((prev) => ({
          updateState: {
            ...prev.updateState,
            phase: event.phase,
            progress: event.progress,
            bytesDownloaded: event.bytesDownloaded,
            totalBytes: event.totalBytes,
            error: event.error,
            ...(event.phase === 'up-to-date'
              ? {
                  currentVersion: event.version,
                  availableUpdate: null,
                }
              : {}),
          },
        }));
      }
    }
  };

  const refreshChatMetaAndMedia = async (
    transport: Transport,
    accountId: AccountId,
    chatId: ChatId,
  ): Promise<void> => {
    const reqAccountSeq = accountSwitchSeq;
    try {
      const [details, mediaRes] = await Promise.all([
        transport.getChat({ accountId, chatId }),
        transport.listMedia({ accountId, chatId }),
      ]);
      if (
        reqAccountSeq !== accountSwitchSeq ||
        get().activeAccountId !== accountId
      ) {
        return;
      }
      set((prev) => ({
        chatDetailsById: {
          ...prev.chatDetailsById,
          [chatId]: details,
        },
        mediaByChat: {
          ...prev.mediaByChat,
          [chatId]: mediaRes.items,
        },
      }));
    } catch {
      // Ignore refresh errors if transport was destroyed or chat is unavailable
    }
  };

  const loadChatData = async (
    transport: Transport,
    accountId: AccountId,
    chatId: ChatId,
  ): Promise<void> => {
    const reqChatSeq = ++chatLoadSeq;
    const reqAccountSeq = accountSwitchSeq;
    const [messagesRes, details, mediaRes] = await Promise.all([
      transport.listMessages({ accountId, chatId }),
      transport.getChat({ accountId, chatId }),
      transport.listMedia({ accountId, chatId }),
    ]);

    // Guard against stale async completion after account switch or newer chat selection
    if (
      reqChatSeq !== chatLoadSeq ||
      reqAccountSeq !== accountSwitchSeq ||
      get().activeAccountId !== accountId ||
      get().activeChatId !== chatId
    ) {
      return;
    }

    set((prev) => ({
      messagesByChat: {
        ...prev.messagesByChat,
        [chatId]: messagesRes.items.map((m) =>
          pendingDeletes.has(m.id)
            ? { ...m, deleted: true, deletedScope: 'everyone' as const }
            : m,
        ),
      },
      chatDetailsById: {
        ...prev.chatDetailsById,
        [chatId]: details,
      },
      mediaByChat: {
        ...prev.mediaByChat,
        [chatId]: mediaRes.items,
      },
    }));

    if (details.unreadCount > 0) {
      if (
        reqChatSeq !== chatLoadSeq ||
        reqAccountSeq !== accountSwitchSeq ||
        get().activeAccountId !== accountId ||
        get().activeChatId !== chatId
      ) {
        return;
      }
      await transport.markRead({ accountId, chatId });
    }
  };

  return {
    ...createInitialDataState(),

    initialize: (injectedTransport?: Transport): Promise<void> => {
      if (!injectedTransport) {
        if (initInFlight) {
          return initInFlight;
        }
        if (get().initialized && activeTransport) {
          return Promise.resolve();
        }
      }

      const myInitSeq = ++initSeq;

      const runInit = async (): Promise<void> => {
        if (activeUnsubscribe) {
          activeUnsubscribe();
          activeUnsubscribe = null;
        }
        if (injectedTransport) {
          if (activeTransport && activeTransport !== injectedTransport) {
            activeTransport.destroy();
          }
          activeTransport = injectedTransport;
        }
        const transport = ensureTransport();
        activeUnsubscribe = transport.subscribe(handleTransportEvent);

        applyThemeToDocument(get().theme);

        await transport.connect();
        if (myInitSeq !== initSeq) {
          return;
        }

        const [snapshot, updateState] = await Promise.all([
          transport.getBootstrapSnapshot(),
          transport.getUpdateState(),
        ]);
        if (myInitSeq !== initSeq) {
          return;
        }

        const firstAccountId =
          snapshot.activeAccountId ?? snapshot.accounts[0]?.id ?? null;

        set({
          initialized: true,
          accounts: snapshot.accounts,
          activeAccountId: firstAccountId,
          updateState,
        });

        if (firstAccountId) {
          await get().switchAccount(firstAccountId);
        }
      };

      const promise = runInit().finally(() => {
        if (initInFlight === promise) {
          initInFlight = null;
        }
      });
      initInFlight = promise;
      return promise;
    },

    switchAccount: async (accountId: AccountId) => {
      flushDraftSave();
      commitAllDeletes();
      const reqAccountSeq = ++accountSwitchSeq;
      filterSeq += 1;
      chatLoadSeq += 1;

      const transport = ensureTransport();
      const prevState = get();
      const prevAccountId = prevState.activeAccountId;

      if (prevAccountId) {
        let prevDrafts = { ...prevState.composer.draftByChat };
        if (
          prevState.composer.mode === 'edit' &&
          prevState.composer.targetMessage
        ) {
          prevDrafts = restoreSavedEditDraft(
            prevAccountId,
            prevState.composer.targetMessage.chatId,
            prevDrafts,
          );
        }
        draftsByAccount.set(prevAccountId, prevDrafts);
      }

      const restoredDrafts = { ...(draftsByAccount.get(accountId) ?? {}) };

      // Immediately isolate account-scoped state before async fetches
      set({
        activeAccountId: accountId,
        activeChatId: null,
        chats: [],
        chatFilter: 'all',
        chatSearchQuery: '',
        messagesByChat: {},
        chatDetailsById: {},
        mediaByChat: {},
        typingByChat: {},
        backups: [],
        backupProgress: null,
        lastExportResult: null,
        lightboxMediaId: null,
        notice: null,
        editingPhoto: null,
        forwarding: null,
        composer: {
          mode: 'idle',
          targetMessage: null,
          draftByChat: restoredDrafts,
        },
        voicePlayback: {
          ...prevState.voicePlayback,
          activeMessageId: null,
          isPlaying: false,
          progress: 0,
        },
      });

      const [chatsRes, backups] = await Promise.all([
        transport.listChats({ accountId, filter: 'all' }),
        transport.listBackups({ accountId }),
      ]);

      if (
        reqAccountSeq !== accountSwitchSeq ||
        get().activeAccountId !== accountId
      ) {
        return;
      }

      const firstChat = chatsRes.items[0] ?? null;

      set({
        chats: chatsRes.items,
        backups,
        activeChatId: firstChat?.id ?? null,
      });

      if (firstChat) {
        await loadChatData(transport, accountId, firstChat.id);
      }
    },

    selectChat: async (chatId: ChatId) => {
      flushDraftSave();
      const { activeAccountId, composer } = get();
      if (!activeAccountId) return;

      const transport = ensureTransport();
      const shouldResetTarget =
        composer.targetMessage !== null && composer.targetMessage.chatId !== chatId;

      set((prev) => {
        if (!shouldResetTarget) {
          return {
            activeChatId: chatId,
            lightboxMediaId: null,
          };
        }
        let nextDrafts = prev.composer.draftByChat;
        if (prev.composer.mode === 'edit' && prev.composer.targetMessage) {
          nextDrafts = restoreSavedEditDraft(
            activeAccountId,
            prev.composer.targetMessage.chatId,
            prev.composer.draftByChat,
          );
          draftsByAccount.set(activeAccountId, nextDrafts);
        }
        return {
          activeChatId: chatId,
          lightboxMediaId: null,
          composer: {
            mode: 'idle',
            targetMessage: null,
            draftByChat: nextDrafts,
          },
        };
      });

      await loadChatData(transport, activeAccountId, chatId);
    },

    setChatFilter: async (filter: ChatFilter) => {
      const reqFilterSeq = ++filterSeq;
      const reqAccountSeq = accountSwitchSeq;
      const { activeAccountId } = get();
      set({ chatFilter: filter });
      if (!activeAccountId) return;

      const transport = ensureTransport();
      const res = await transport.listChats({ accountId: activeAccountId, filter });
      if (
        reqFilterSeq !== filterSeq ||
        reqAccountSeq !== accountSwitchSeq ||
        get().activeAccountId !== activeAccountId
      ) {
        return;
      }
      set({ chats: res.items });
    },

    setChatSearchQuery: (query: string) => {
      set({ chatSearchQuery: query });
    },

    searchMessages: async (query: string, chatId?: ChatId) => {
      const { activeAccountId } = get();
      if (!activeAccountId || !query.trim()) {
        return [];
      }
      const transport = ensureTransport();
      const res = await transport.searchMessages({
        accountId: activeAccountId,
        query,
        chatId,
      });
      return res.items;
    },

    sendMessage: async (body, options) => {
      const { activeAccountId, activeChatId, composer } = get();
      if (!activeAccountId || !activeChatId) {
        return null;
      }

      const transport = ensureTransport();

      // If composer is in edit mode, editing the target message updates in place
      if (composer.mode === 'edit' && composer.targetMessage) {
        const edited = await transport.editMessage({
          accountId: activeAccountId,
          chatId: activeChatId,
          messageId: composer.targetMessage.id,
          text: body,
        });

        if (get().activeAccountId === activeAccountId) {
          set((prev) => {
            const restored = restoreSavedEditDraft(
              activeAccountId,
              activeChatId,
              prev.composer.draftByChat,
            );
            const nextDrafts =
              restored === prev.composer.draftByChat
                ? (() => {
                    const copy = { ...prev.composer.draftByChat };
                    delete copy[activeChatId];
                    return copy;
                  })()
                : restored;
            draftsByAccount.set(activeAccountId, nextDrafts);
            return {
              composer: {
                mode: 'idle',
                targetMessage: null,
                draftByChat: nextDrafts,
              },
            };
          });
        } else {
          savedDraftBeforeEdit.delete(editDraftKey(activeAccountId, activeChatId));
          const saved = draftsByAccount.get(activeAccountId);
          if (saved && activeChatId in saved) {
            const nextSaved = { ...saved };
            delete nextSaved[activeChatId];
            draftsByAccount.set(activeAccountId, nextSaved);
          }
        }

        await refreshChatMetaAndMedia(transport, activeAccountId, activeChatId);
        return edited;
      }

      const replyToMessageId =
        options?.replyToMessageId ??
        (composer.mode === 'reply' ? composer.targetMessage?.id : undefined);

      // A save still waiting would put the sent text back as a draft
      const heldDraft = options?.keepDraft ? null : takePendingDraftSave();
      let sent: MessageRecord;
      try {
        sent = await transport.sendMessage({
          accountId: activeAccountId,
          chatId: activeChatId,
          body,
          kind: options?.kind,
          media: options?.media,
          voiceNote: options?.voiceNote,
          poll: options?.poll,
          replyToMessageId,
        });
      } catch (error) {
        if (heldDraft && !pendingDraftSave) {
          scheduleDraftSave(
            heldDraft.accountId,
            heldDraft.chatId,
            heldDraft.text,
          );
        }
        throw error;
      }

      if (get().activeAccountId === activeAccountId) {
        set((prev) => {
          const nextDrafts = { ...prev.composer.draftByChat };
          if (!options?.keepDraft) delete nextDrafts[activeChatId];
          draftsByAccount.set(activeAccountId, nextDrafts);
          return {
            composer: {
              mode: 'idle',
              targetMessage: null,
              draftByChat: nextDrafts,
            },
          };
        });
      } else {
        const saved = draftsByAccount.get(activeAccountId);
        if (!options?.keepDraft && saved && activeChatId in saved) {
          const nextSaved = { ...saved };
          delete nextSaved[activeChatId];
          draftsByAccount.set(activeAccountId, nextSaved);
        }
      }

      // Sending clears the saved draft on the other side
      const kept = options?.keepDraft && get().composer.draftByChat[activeChatId];
      if (kept && get().activeAccountId === activeAccountId) get().setDraft(activeChatId, kept);

      if (sent.media || sent.voiceNote || URL_TEST_REGEX.test(sent.body)) {
        await refreshChatMetaAndMedia(transport, activeAccountId, activeChatId);
      }

      return sent;
    },

    editMessage: async (chatId, messageId, text) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return null;
      const transport = ensureTransport();
      const edited = await transport.editMessage({
        accountId: activeAccountId,
        chatId,
        messageId,
        text,
      });
      await refreshChatMetaAndMedia(transport, activeAccountId, chatId);
      return edited;
    },

    deleteMessage: async (chatId, messageId, scope = 'everyone') => {
      const { activeAccountId, messagesByChat, composer } = get();
      if (!activeAccountId) return;
      const accountId = activeAccountId;
      const original = messagesByChat[chatId]?.find((m) => m.id === messageId);
      if (!original || original.deleted) return;
      if (composer.targetMessage?.id === messageId) get().clearComposerTarget();

      const put = (message: MessageRecord) =>
        set((prev) => {
          const current = prev.messagesByChat[chatId];
          if (!current || prev.activeAccountId !== accountId) return prev;
          return {
            messagesByChat: {
              ...prev.messagesByChat,
              [chatId]: current.map((m) => (m.id === messageId ? message : m)),
            },
            chats: prev.chats.map((c) =>
              c.id === chatId && c.lastMessage?.id === messageId
                ? { ...c, lastMessage: message }
                : c,
            ),
          };
        });

      put({ ...original, deleted: true, deletedScope: scope });
      set((prev) => ({
        mediaByChat: {
          ...prev.mediaByChat,
          [chatId]: (prev.mediaByChat[chatId] ?? []).filter((m) => m.messageId !== messageId),
        },
        chatDetailsById:
          original.isStarred && prev.chatDetailsById[chatId]
            ? {
                ...prev.chatDetailsById,
                [chatId]: {
                  ...prev.chatDetailsById[chatId],
                  starredCount: prev.chatDetailsById[chatId].starredCount - 1,
                },
              }
            : prev.chatDetailsById,
      }));
      pendingDeletes.set(messageId, {
        accountId,
        chatId,
        original,
        timer: setTimeout(() => {
          void commitDelete(messageId)
            .then(() => {
              const transport = activeTransport;
              if (transport) return refreshChatMetaAndMedia(transport, accountId, chatId);
            })
            .catch(() => {
              put(original);
              get().showNotice('Couldn’t delete the message. It is back in the chat.');
            });
        }, DELETE_UNDO_MS),
      });
      get().showNotice('Message deleted', () => {
        const pending = pendingDeletes.get(messageId);
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingDeletes.delete(messageId);
        put(pending.original);
        if (activeTransport) void refreshChatMetaAndMedia(activeTransport, accountId, chatId);
      });
    },

    toggleReaction: async (chatId, messageId, emoji) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.toggleReaction({
        accountId: activeAccountId,
        chatId,
        messageId,
        emoji,
      });
    },

    starMessage: async (chatId, messageId, starred) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.starMessage({
        accountId: activeAccountId,
        chatId,
        messageId,
        starred,
      });
      await refreshChatMetaAndMedia(transport, activeAccountId, chatId);
    },

    votePoll: async (chatId, messageId, optionId) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.votePoll({
        accountId: activeAccountId,
        chatId,
        messageId,
        optionId,
      });
    },

    listStickers: async () => {
      const { activeAccountId } = get();
      if (!activeAccountId) return [];
      return ensureTransport().listStickers({ accountId: activeAccountId });
    },

    searchGifs: async (query, cursor) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return { items: [] };
      return ensureTransport().searchGifs({ accountId: activeAccountId, query, cursor });
    },

    hasGifKey: () => ensureTransport().hasGifKey(),
    setGifKey: (key) => ensureTransport().setGifKey({ key }),

    setEditingPhoto: (editingPhoto) => set({ editingPhoto }),
    setForwarding: (forwarding) => set({ forwarding }),

    listRecipients: async () => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return [];
      const transport = ensureTransport();
      const [{ items }, contacts] = await Promise.all([
        transport.listChats({ accountId, filter: 'all' }),
        transport.listContacts({ accountId }),
      ]);
      const known = new Set(items.flatMap((c) => (c.isGroup ? [c.id] : [c.id, c.title])));
      return [
        ...items.map(({ id, title, avatarUrl, isGroup, isSelfChat }) => ({ id, title, avatarUrl, isGroup, isSelfChat })),
        ...contacts
          .filter((c) => !known.has(c.id) && !known.has(c.displayName))
          .map((c) => ({ id: c.id, title: c.displayName, avatarUrl: c.avatarUrl, contactId: c.id })),
      ];
    },

    sendToChats: async (to, messages) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return;
      const transport = ensureTransport();
      for (const { id, contactId } of to) {
        const chatId = contactId ? (await transport.startChat({ accountId, contactId })).id : id;
        for (const message of messages) {
          await transport.sendMessage({ ...message, accountId, chatId, keepDraft: true });
        }
        if (get().messagesByChat[chatId]) void refreshChatMetaAndMedia(transport, accountId, chatId);
      }
    },

    forwardMessages: (messages, to) =>
      get().sendToChats(
        to,
        messages
          .filter((m) => !m.deleted && m.kind !== 'system')
          .map((m) => ({
            kind: m.kind as OutgoingMessage['kind'],
            body: m.body,
            media: m.media && { ...m.media, mediaId: undefined },
            voiceNote: m.voiceNote && { ...m.voiceNote, mediaId: undefined, listened: false },
            poll: m.poll && {
              question: m.poll.question,
              options: m.poll.options.map((o) => o.label),
              multiSelect: m.poll.multiSelect,
            },
            forwarded: true,
          })),
      ),

    listContacts: async () => {
      const { activeAccountId } = get();
      if (!activeAccountId) return [];
      return ensureTransport().listContacts({ accountId: activeAccountId });
    },

    startChat: async (who) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return null;
      const chat = await ensureTransport().startChat({ accountId: activeAccountId, ...who });
      if (get().activeAccountId !== activeAccountId) return null;
      set((prev) => ({ chatDetailsById: { ...prev.chatDetailsById, [chat.id]: chat } }));
      return chat.id;
    },

    togglePin: async (chatId) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.togglePin({ accountId: activeAccountId, chatId });
    },

    toggleArchive: async (chatId) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      const before = get().chats.find((c) => c.id === chatId);
      const chat = await transport.toggleArchive({ accountId: activeAccountId, chatId });
      get().showNotice(
        chat.isArchived ? 'Chat archived' : 'Chat moved back to the list',
        () => {
          void transport
            .toggleArchive({
              accountId: activeAccountId,
              chatId,
              archived: !chat.isArchived,
            })
            .then(() => {
              // Archiving also unpins
              if (before?.isPinned && chat.isArchived) {
                return transport.togglePin({
                  accountId: activeAccountId,
                  chatId,
                  pinned: true,
                });
              }
            })
            .catch(() => {});
        },
      );
    },

    toggleMute: async (chatId) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.toggleMute({ accountId: activeAccountId, chatId });
    },

    markChatRead: async (chatId) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.markRead({ accountId: activeAccountId, chatId });
    },

    setComposerMode: (mode, targetMessage = null) => {
      set((prev) => {
        const accountId = prev.activeAccountId;
        let nextDrafts = { ...prev.composer.draftByChat };

        const wasEditing =
          prev.composer.mode === 'edit' && prev.composer.targetMessage !== null;

        if (wasEditing) {
          const prevEditChatId = prev.composer.targetMessage!.chatId;
          if (mode !== 'edit' || targetMessage?.chatId !== prevEditChatId) {
            nextDrafts = restoreSavedEditDraft(accountId, prevEditChatId, nextDrafts);
            if (accountId) {
              draftsByAccount.set(accountId, nextDrafts);
            }
          }
        }

        if (mode === 'edit' && targetMessage) {
          if (accountId) {
            const key = editDraftKey(accountId, targetMessage.chatId);
            if (!savedDraftBeforeEdit.has(key)) {
              savedDraftBeforeEdit.set(key, nextDrafts[targetMessage.chatId]);
            }
          }
          nextDrafts[targetMessage.chatId] = targetMessage.body;
        }

        return {
          composer: {
            mode,
            targetMessage,
            draftByChat: nextDrafts,
          },
        };
      });
    },

    clearComposerTarget: () => {
      set((prev) => {
        const accountId = prev.activeAccountId;
        let nextDrafts = prev.composer.draftByChat;
        if (prev.composer.mode === 'edit' && prev.composer.targetMessage) {
          nextDrafts = restoreSavedEditDraft(
            accountId,
            prev.composer.targetMessage.chatId,
            prev.composer.draftByChat,
          );
          if (accountId) {
            draftsByAccount.set(accountId, nextDrafts);
          }
        }
        return {
          composer: {
            mode: 'idle',
            targetMessage: null,
            draftByChat: nextDrafts,
          },
        };
      });
    },

    setDraft: (chatId, text) => {
      const { activeAccountId, composer } = get();
      const isEditingThisChat =
        composer.mode === 'edit' && composer.targetMessage?.chatId === chatId;

      set((prev) => {
        const nextDrafts = { ...prev.composer.draftByChat };
        if (text) {
          nextDrafts[chatId] = text;
        } else {
          delete nextDrafts[chatId];
        }
        if (activeAccountId && !isEditingThisChat) {
          draftsByAccount.set(activeAccountId, nextDrafts);
        }
        return {
          composer: {
            ...prev.composer,
            draftByChat: nextDrafts,
          },
        };
      });

      if (activeAccountId && !isEditingThisChat && activeTransport) {
        scheduleDraftSave(activeAccountId, chatId, text);
      }
    },

    sendPresence: async (chatId, state) => {
      const { activeAccountId } = get();
      if (!activeAccountId || !chatId || !activeTransport) {
        return;
      }
      try {
        await activeTransport.sendPresence({
          accountId: activeAccountId,
          chatId,
          state,
        });
      } catch {
        // Non-fatal: never interrupt typing on transient disconnects
      }
    },

    setTheme: (theme) => {
      switchThemeOnDocument(theme);
      set({ theme });
    },

    toggleTheme: (origin) => {
      const next: ThemeMode = get().theme === 'obsidian' ? 'alabaster' : 'obsidian';
      switchThemeOnDocument(next, origin);
      set({ theme: next });
    },

    setListHidden: (listHidden) => set({ listHidden }),
    showNotice: (text, undo) => {
      noticeSeq += 1;
      set({ notice: { id: noticeSeq, text, undo } });
    },
    hideNotice: () => set({ notice: null }),

    setSlowMo: (slowMo) => set({ slowMo }),
    toggleSlowMo: () => set((prev) => ({ slowMo: !prev.slowMo })),
    setRightDrawer: (rightDrawer) => set({ rightDrawer }),
    setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
    setBackupModalOpen: (backupModalOpen) => set({ backupModalOpen }),
    setUpdateModalOpen: (updateModalOpen) => set({ updateModalOpen }),
    setLightboxMediaId: (lightboxMediaId) => set({ lightboxMediaId }),

    playVoiceNote: (messageId) => {
      set((prev) => ({
        voicePlayback: {
          ...prev.voicePlayback,
          activeMessageId: messageId,
          isPlaying: true,
          progress:
            prev.voicePlayback.activeMessageId === messageId
              ? prev.voicePlayback.progress
              : 0,
        },
      }));
    },

    pauseVoiceNote: () => {
      set((prev) => ({
        voicePlayback: {
          ...prev.voicePlayback,
          isPlaying: false,
        },
      }));
    },

    toggleVoicePlayback: (messageId) => {
      const { voicePlayback } = get();
      if (voicePlayback.activeMessageId === messageId && voicePlayback.isPlaying) {
        get().pauseVoiceNote();
      } else {
        get().playVoiceNote(messageId);
      }
    },

    seekVoiceNote: (progress) => {
      const clamped = Math.max(0, Math.min(1, progress));
      set((prev) => ({
        voicePlayback: {
          ...prev.voicePlayback,
          progress: clamped,
        },
      }));
    },

    setVoiceSpeed: (speed) => {
      set((prev) => ({
        voicePlayback: {
          ...prev.voicePlayback,
          speed,
        },
      }));
    },

    cycleVoiceSpeed: () => {
      const current = get().voicePlayback.speed;
      const next = VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(current) + 1) % VOICE_SPEEDS.length]!;
      get().setVoiceSpeed(next);
    },

    refreshBackups: async () => {
      const reqAccountSeq = accountSwitchSeq;
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      const backups = await transport.listBackups({ accountId: activeAccountId });
      if (
        reqAccountSeq === accountSwitchSeq &&
        get().activeAccountId === activeAccountId
      ) {
        set({ backups });
      }
    },

    createBackup: async (options) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return null;
      const transport = ensureTransport();
      return transport.createBackup({
        accountId: activeAccountId,
        encrypted: options?.encrypted,
        includesMedia: options?.includesMedia,
        passphrase: options?.passphrase,
      });
    },

    exportChat: async (chatId, format, includeMedia = true) => {
      const reqAccountSeq = accountSwitchSeq;
      const { activeAccountId } = get();
      if (!activeAccountId) return null;
      const transport = ensureTransport();
      const result = await transport.exportChat({
        accountId: activeAccountId,
        chatId,
        format,
        includeMedia,
      });
      if (
        reqAccountSeq === accountSwitchSeq &&
        get().activeAccountId === activeAccountId
      ) {
        set({ lastExportResult: result });
      }
      return result;
    },

    checkForUpdates: async () => {
      const transport = ensureTransport();
      const prevPhase = get().updateState.phase;
      const preserveActivePhase =
        prevPhase === 'downloading' ||
        prevPhase === 'verifying' ||
        prevPhase === 'ready' ||
        prevPhase === 'restarting';

      if (!preserveActivePhase) {
        set((prev) => ({
          updateState: { ...prev.updateState, phase: 'checking', error: undefined },
        }));
      }

      try {
        const info = await transport.checkForUpdates();
        const nextState = await transport.getUpdateState();
        set({ updateState: nextState });
        return info;
      } catch (err) {
        set((prev) => ({
          updateState: {
            ...prev.updateState,
            phase: 'error',
            error: err instanceof Error ? err.message : 'Failed to check for updates',
          },
        }));
        throw err;
      }
    },

    downloadUpdate: async () => {
      const transport = ensureTransport();
      const nextState = await transport.downloadUpdate();
      set({ updateState: nextState });
    },

    applyUpdate: async () => {
      const transport = ensureTransport();
      const nextState = await transport.applyUpdate();
      set({ updateState: nextState });
    },
  };
});

/**
 * Initializes the global Lanner store with an optional injected `Transport`
 * (defaults to `createTransport()`).
 */
export async function initStore(transport?: Transport): Promise<void> {
  await useLannerStore.getState().initialize(transport);
}

/**
 * Resets the store and tears down active transport subscriptions (for tests).
 */
export function resetStore(): void {
  initSeq += 1;
  initInFlight = null;
  accountSwitchSeq = 0;
  filterSeq = 0;
  chatLoadSeq = 0;
  takePendingDraftSave();
  for (const pending of pendingDeletes.values()) clearTimeout(pending.timer);
  pendingDeletes.clear();
  if (activeUnsubscribe) {
    activeUnsubscribe();
    activeUnsubscribe = null;
  }
  if (activeTransport) {
    activeTransport.destroy();
    activeTransport = null;
  }
  draftsByAccount.clear();
  savedDraftBeforeEdit.clear();
  useLannerStore.setState(createInitialDataState());
  applyThemeToDocument('obsidian');
}
