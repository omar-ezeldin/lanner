import { soundIn } from '@/lib/audio';
import {
  VOICE_SPEEDS,
  savedVoiceSpeeds,
  saveVoiceSpeeds,
  speedKey,
  type VoiceSpeed,
  type VoiceSpeeds,
} from '@/lib/voiceSpeed';
import { beginsTurn, keepSounds, playSound, readySounds, savedSounds, type Sound, type SoundChoice } from '@/lib/sounds';
import { BLUETOOTH_MS, saveSoundDelays, savedSoundDelays, type SoundDelays } from '@/lib/soundDelay';
import type { StartStep } from '@/lib/starting';
import type { Drawing } from '@/lib/marks';
import { withReaction } from '@/lib/channels';
import { askAgain } from '@/lib/pictures';
import { detectTextDirection } from '@/lib/bidi';
import { downloadText, saveAs } from '@/lib/download';
import { LannerTransportError } from '@/transport/types';
import { create } from 'zustand';
import { openKey, saveOpenCommunities, savedOpenCommunities } from '@/lib/communities';
import { saveMoves, savedMoves, type Move, type Moves } from '@/lib/moved';
import { takeOldFavorites } from '@/lib/stickers';
import {
  type Speaker,
  openTransport,
  type LinkState,
  type AccountId,
  type AccountSummary,
  type BackupInfo,
  type BackupProgressState,
  type ChatDetails,
  type ClipChoice,
  type StickerInfo,
  type DesktopSettings,
  type StickerShown,
  type ChatChange,
  type Call,
  type MessageInfo,
  type GifPage,
  type Contact,
  type Person,
  type StatusPerson,
  type Channel,
  type ChannelPost,
  type GroupChange,
  type GroupInvite,
  type GroupResult,
  type ProfileChange,
  type StatusPost,
  type MediaAttachment,
  STATUS_CHAT,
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
  type LinkPreview,
} from '@/transport';
import { playReveal, prefersReducedMotion } from '@/motion/springs';

export type ThemeMode = 'obsidian' | 'alabaster';
/** 'person': only somebody's profile, with nothing to go back to. */
export type RightDrawerTab = null | 'person' | 'info' | 'media' | 'search' | 'backup';
export type ComposerMode = 'idle' | 'reply' | 'edit' | 'voice';
export { VOICE_SPEEDS, type VoiceSpeed };

export type OutgoingMessage = Omit<SendMessageInput, 'accountId' | 'chatId' | 'clientTempId'>;

/** Somebody to send to: a chat, or a contact there is no chat with yet. */
export interface Recipient {
  id: string;
  title: string;
  avatarUrl?: string;
  isGroup?: boolean;
  isSelfChat?: boolean;
  /** The community it is a group of. */
  community?: string;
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

/** Asked before something that can't be taken back, or to get a name. */
export interface Question {
  title: string;
  text: string;
  action: string;
  danger?: boolean;
  /** There is a line to fill in, and this is what goes in it. */
  field?: string;
  run: (value: string) => unknown;
}

/** Can something be written in this chat? Not to somebody blocked, in a group you left, or where only admins write. */
/** A chat, also when the list is filtered and it isn't in it. */
const notOnline = <T extends { presence?: ChatSummary['presence'] }>(c: T): T => (c.presence === 'online' ? { ...c, presence: 'offline' } : c);

export const chatOf = (s: Pick<LannerState, 'chats' | 'chatDetailsById'>, id: ChatId | null | undefined): ChatSummary | undefined =>
  id ? (s.chats.find((c) => c.id === id) ?? s.chatDetailsById[id]) : undefined;

export function canWriteIn(chatId: ChatId): boolean {
  const chat = chatOf(useLannerStore.getState(), chatId);
  return !chat?.isBlocked && !chat?.hasLeft && !chat?.adminsOnly && !chat?.isOfficial;
}

export interface ComposerState {
  mode: ComposerMode;
  targetMessage: MessageRecord | null;
  draftByChat: Record<string, string>;
}

export interface VoicePlaybackState {
  activeMessageId: string | null;
  /** That message: it plays on when its chat is closed. */
  note: MessageRecord | null;
  isPlaying: boolean;
  /** Where it was at `since`. Where it is now: `voicePlace`. */
  progress: number;
  /** `performance.now()` when it last started, moved or changed speed; null while it stands. */
  since: number | null;
  /** That message's speed. */
  speed: VoiceSpeed;
  /** Counts how often it was put somewhere else by hand. */
  moved: number;
}

const voicePerMs = (v: VoicePlaybackState) => {
  const lasts = v.note?.voiceNote?.durationMs ?? 1000;
  // Nobody knows how long it is: the line stands still instead of filling in a second
  return lasts < 1 ? 0 : v.speed / Math.max(1000, lasts);
};

/** Real sound, where there is one: the demo's own notes have none. */
export const soundOf = (url: string | undefined): string | undefined =>
  url && /^(blob:|https?:|\/api\/)/.test(url) ? url : undefined;

/** How far a voice message is, 0 to 1. */
export const voicePlace = (v: VoicePlaybackState): number =>
  v.since === null ? v.progress : Math.min(1, v.progress + (performance.now() - v.since) * voicePerMs(v));

const NO_VOICE = { activeMessageId: null, note: null, isPlaying: false, progress: 0, since: null };

const MIC_READY_KEY = 'lanner.mic-ready';
function savedMicReady(): boolean {
  try {
    return localStorage.getItem(MIC_READY_KEY) === '1';
  } catch {
    return false;
  }
}

/** How late sound is heard where it is played now, in ms. */
export const soundDelayOf = (s: Pick<LannerState, 'speaker' | 'soundDelays'>): number =>
  s.soundDelays[s.speaker.name] ?? (s.speaker.bluetooth ? BLUETOOTH_MS : 0);

/** Its own speed, then its chat's, then the one for all. */
export function voiceSpeedOf(s: LannerState, message: MessageRecord): VoiceSpeed {
  const chat = chatOf(s, message.chatId)?.voiceSpeed as VoiceSpeed | undefined;
  return s.voiceSpeeds.own[speedKey(s.activeAccountId, message.id)] ?? chat ?? s.voiceSpeeds.all;
}

export interface TypingIndicator {
  participantName?: string;
  state: 'typing' | 'recording';
  /** Everybody who writes right now, the latest first. */
  people: Typist[];
}

export interface Typist {
  id: string;
  name?: string;
  state: 'typing' | 'recording';
}

/** Without this one; `null` when nobody is left. */
function withoutTypist(now: TypingIndicator | null | undefined, id: string, name?: string): TypingIndicator | null {
  const people = now?.people.filter((p) => p.id !== id && !(name && p.name === name)) ?? [];
  if (now && people.length === now.people.length) return now;
  return people[0] ? { participantName: people[0].name, state: people[0].state, people } : null;
}

/** A short message with a way back. A new one takes the place of the old one. */
export interface Notice {
  id: number;
  text: string;
  undo?: () => void;
  /** Something else to do now than taking it back. */
  next?: { label: string; run: () => void };
}

export interface LannerState {
  initialized: boolean;
  accounts: AccountSummary[];
  activeAccountId: AccountId | null;
  chats: ChatSummary[];
  chatsKnown: boolean;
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
  /** A PDF that is read inside Lanner. */
  reading: { url: string; name: string } | null;
  /** The chat list is folded away. */
  listHidden: boolean;
  /** Everything is made up: things only a demo can do are there too. */
  demo: boolean;
  /** Why the app couldn't start. */
  startError: string | null;
  /** The window for linking: with an account, that one is linked again. */
  linking: { accountId?: AccountId } | null;
  link: LinkState;
  /** Where the messages before the loaded ones start; nothing when there are none. */
  olderByChat: Record<ChatId, string | undefined>;
  notice: Notice | null;
  editingPhoto: PhotoToEdit | null;
  forwarding: MessageRecord[] | null;
  /** Messages chosen in the open chat; null when nothing is being chosen. */
  selected: MessageId[] | null;
  /** Where the new messages begin in the open chat. Stays until another chat is opened or something is sent. */
  newFrom: NewFrom | null;
  /** A new object with each send, so the list can go to its end. */
  sentFrom: { chatId: ChatId } | null;
  /** What was searched for, to be marked in the open chat; the message is the result one stands at. */
  found: { chatId: ChatId; query: string; messageId?: MessageId } | null;
  question: Question | null;
  /** The message whose readers are shown. */
  infoFor: MessageRecord | null;
  /** News about that message since its window was opened. */
  infoNow: MessageInfo | null;
  /** Whose list of reactions is open, and the emoji it starts with. */
  reactedTo: { chatId: ChatId; messageId: MessageId; emoji?: string } | null;
  /** The one call there is, in whichever account. */
  call: Call | null;
  /** What there is to filter by: the labels in use, and whether any chat is a favorite. */
  chatTags: { labels: string[]; favorites: boolean };
  composer: ComposerState;
  voicePlayback: VoicePlaybackState;
  voiceSpeeds: VoiceSpeeds;
  speaker: Speaker;
  soundDelays: SoundDelays;
  /** Keeps the microphone open while Lanner is in front, so that a voice message starts at once. */
  micReady: boolean;
  /** Which short sounds are heard in the chat. */
  sounds: SoundChoice;
  /** How much of a message's file has gone out, in percent. */
  uploads: Record<MessageId, number>;
  /** The same for files that come from WhatsApp, by `comingKey`. 100 is here, null didn't come. */
  downloads: Record<string, number | null>;
  setSound: (name: Sound, on: boolean) => void;
  voiceInView: string | null;
  /** Played since the app was opened. */
  heardVoice: Record<string, true>;

  // Actions
  initialize: (transport?: Transport) => Promise<void>;
  openLinking: (accountId?: AccountId) => void;
  closeLinking: () => void;
  startLink: (phoneNumber?: string) => Promise<void>;
  unlinkAccount: (accountId: AccountId) => Promise<void>;
  reconnectAccount: (accountId: AccountId) => Promise<void>;
  getQuiet: () => Promise<boolean>;
  setQuiet: (on: boolean) => Promise<void>;
  getHidden: () => Promise<boolean>;
  setHidden: (on: boolean) => Promise<void>;
  getDesktopSettings: () => Promise<DesktopSettings | null>;
  setDesktopSettings: (change: Partial<DesktopSettings>) => Promise<void>;
  previewNotification: () => Promise<void>;
  loadOlder: (chatId: ChatId) => Promise<void>;
  /** Loads back until this message is there. False when it isn't in the chat. */
  loadUntil: (chatId: ChatId, messageId: MessageId) => Promise<boolean>;
  switchAccount: (accountId: AccountId) => Promise<void>;
  selectChat: (chatId: ChatId) => Promise<void>;
  setChatFilter: (filter: ChatFilter) => Promise<void>;
  /** Every chat, whatever filter is on: for searching. */
  listEveryChat: () => Promise<ChatSummary[]>;
  setChatSearchQuery: (query: string) => void;
  searchMessages: (query: string, chatId?: ChatId, limit?: number) => Promise<SearchHit[]>;

  linkPreview: (url: string) => Promise<LinkPreview | null>;
  sendMessage: (
    body: string,
    options?: Partial<
      Pick<SendMessageInput, 'kind' | 'media' | 'voiceNote' | 'poll' | 'replyToMessageId' | 'mentions' | 'linkUrl' | 'link' | 'viewOnce'>
    > & {
      /** What is typed stays in the box: a sticker goes out beside it. */
      keepDraft?: boolean;
      /** The open chat, unless said: several files go out one after another. */
      chatId?: ChatId;
      /** The same for the account. */
      accountId?: AccountId;
      /** What it answers or changes: what stood in the box when it was sent. Unsaid, what stands there now. */
      from?: Pick<ComposerState, 'mode' | 'targetMessage'>;
      /** Whether what goes out still stands in the box. Asked when it is out; a recording looks like any other. */
      stillThere?: () => boolean;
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
  /** `done`: how many of the messages each one has already, `Infinity` for all. Tried again with it, nobody gets one twice. */
  sendToChats: (to: Recipient[], messages: OutgoingMessage[], done?: Map<string, number>) => Promise<void>;
  forwardMessages: (messages: MessageRecord[], to: Recipient[], done?: Map<string, number>) => Promise<void>;
  listContacts: () => Promise<Contact[]>;
  listStickers: () => Promise<ClipChoice[]>;
  getStickerInfo: (id: string) => Promise<StickerInfo>;
  setStickerFavorite: (id: string, on: boolean) => Promise<void>;
  /** Whose profile is open. The name is what was pressed; the rest comes. */
  createGroup: (group: GroupChange) => Promise<GroupResult | null>;
  changeGroup: (chatId: ChatId, change: GroupChange) => Promise<GroupResult | null>;
  groupLink: (chatId: ChatId, reset?: boolean) => Promise<string>;
  /** The invite link that is looked at; empty while one is still to be pasted. */
  joining: string | null;
  setJoining: (link: string | null) => void;
  lookAtInvite: (link: string) => Promise<GroupInvite>;
  joinGroup: (link: string) => Promise<GroupResult | null>;
  setProfile: (change: ProfileChange) => Promise<void>;
  /** Followed channels; nothing until they were asked for. */
  channels: Channel[] | null;
  /** One that was looked at through its link, and may not be followed. */
  lookedChannel: Channel | null;
  openChannel: string | null;
  /** A channel lies over the open chat, or a narrow window shows the list: nobody sees what comes in it. */
  chatCovered: boolean;
  /** Counts up when something from outside brings a chat to the front. */
  chatCalled: number;
  callChat: () => void;
  setOpenChannel: (id: string | null) => void;
  refreshChannels: () => Promise<void>;
  /** The newest posts, or older ones before a post; says whether there were any. */
  loadPosts: (channelId: string, before?: number) => Promise<boolean>;
  seeChannel: (channelId: string) => Promise<void>;
  lookAtChannel: (code: string) => Promise<void>;
  followChannel: (channelId: string, on: boolean) => Promise<void>;
  reactToPost: (post: ChannelPost, emoji: string) => Promise<void>;
  /** Who posted a status in the last 24 hours, for the account in front. */
  statuses: StatusPerson[];
  refreshStatuses: () => Promise<void>;
  /** Whose status is being watched, and where to start. */
  watching: { personId: string; postId?: string } | null;
  setWatching: (watching: { personId: string; postId?: string } | null) => void;
  /** The window for a new status. */
  postingStatus: boolean;
  setPostingStatus: (open: boolean) => void;
  seeStatus: (id: string) => Promise<void>;
  postStatus: (post: { body: string; background?: string; media?: MediaAttachment }) => Promise<void>;
  deleteStatus: (id: string) => Promise<void>;
  /** Goes to the chat with them, with their status above it. */
  answerStatus: (post: StatusPost, text: string) => Promise<void>;
  personCard: { id: string; name: string } | null;
  setPersonCard: (person: { id: string; name: string } | null) => void;
  getPerson: (id: string) => Promise<Person>;
  /** Whose picture is looked at. */
  face: { name: string; url: string } | null;
  setFace: (face: { name: string; url: string } | null) => void;
  /** What the start waits for; null once the chats were there. */
  starting: StartStep | null;
  stickerCard: StickerShown | null;
  setStickerCard: (sticker: StickerShown | null) => void;
  searchGifs: (query?: string, cursor?: string) => Promise<GifPage>;
  hasGifKey: () => Promise<boolean>;
  setGifKey: (key: string | null) => Promise<void>;
  /** Opens the chat with one person and gives its id, or null when the account was changed meanwhile. */
  startChat: (who: { contactId?: string; phoneNumber?: string }) => Promise<ChatId | null>;
  togglePin: (chatId: ChatId) => Promise<void>;
  toggleArchive: (chatId: ChatId) => Promise<void>;
  /** `until`: when it ends by itself. */
  toggleMute: (chatId: ChatId, until?: string) => Promise<void>;
  updateChat: (chatId: ChatId, change: ChatChange) => Promise<void>;
  clearChat: (chatId: ChatId) => Promise<void>;
  deleteChat: (chatId: ChatId) => Promise<void>;
  leaveGroup: (chatId: ChatId) => Promise<void>;
  setMember: (chatId: ChatId, memberId: string, role: 'admin' | 'member' | null) => Promise<void>;
  closeChat: () => void;
  startCall: (chatId: ChatId, video: boolean) => Promise<void>;
  /** Lets somebody from the demo call you. False when there is no demo. */
  rehearseCall: (video: boolean) => boolean;
  answerCall: () => Promise<void>;
  endCall: () => Promise<void>;
  setCall: (change: { muted?: boolean; camera?: boolean }) => Promise<void>;
  ask: (question: Question | null) => void;
  setInfoFor: (message: MessageRecord | null) => void;
  setReactedTo: (reactedTo: LannerState['reactedTo']) => void;
  refreshChatTags: () => Promise<void>;
  getPhoneNumber: (chatId: ChatId) => Promise<string | undefined>;
  pinMessage: (chatId: ChatId, messageId: MessageId, pinned: boolean) => Promise<void>;
  getMessageInfo: (chatId: ChatId, messageId: MessageId) => Promise<MessageInfo | null>;
  /** Opens the chat with the sender and answers there. */
  replyPrivately: (message: MessageRecord) => Promise<void>;
  /** Chooses messages in the open chat; `null` ends it. */
  setSelected: (messageIds: MessageId[] | null) => void;
  toggleSelected: (messageId: MessageId) => void;
  deleteMessages: (chatId: ChatId, messageIds: MessageId[], scope: 'me' | 'everyone') => Promise<void>;
  /** What you deleted for everyone since the app was opened, so it isn't lost to you. */
  takenBack: Record<string, MessageRecord>;
  /** Unfolded in the chat list; keys from `openKey`. Remembered on this computer. */
  openCommunities: string[];
  /** Rows of the chat list that were moved by hand, by account. */
  movedRows: Record<AccountId, Moves>;
  /** Null: back to its normal place. */
  moveRow: (rowId: string, move: Move | null) => void;
  setCommunityOpen: (communityId: string, open: boolean) => void;
  listCommunityChats: (communityId: string) => Promise<ChatSummary[]>;
  /** A text goes back into the message box, anything else is sent once more. */
  bringBack: (message: MessageRecord) => Promise<void>;
  markChatRead: (chatId: ChatId) => Promise<void>;

  setComposerMode: (mode: ComposerMode, targetMessage?: MessageRecord | null) => void;
  clearComposerTarget: () => void;
  setDraft: (chatId: ChatId, text: string) => void;
  /** Words that didn't go out, beside what was written since. A change that is being made isn't touched: they wait under it. */
  wordsBack: (chatId: ChatId, text: string) => void;
  sendPresence: (chatId: ChatId, state: OutboundPresenceState) => Promise<void>;
  /** Once more, for one that wasn't sent. */
  resendMessage: (chatId: ChatId, messageId: MessageId) => Promise<void>;

  setTheme: (theme: ThemeMode) => void;
  /** `origin`: where the circle of the new theme opens, or closes on the way back. */
  toggleTheme: (origin?: { x: number; y: number }) => void;
  setListHidden: (hidden: boolean) => void;
  showNotice: (text: string, undo?: () => void, next?: Notice['next']) => void;
  /** Addresses of files that are on their way to be saved. */
  savingFiles: string[];
  saveFile: (url: string, name: string) => Promise<void>;
  /** Saves text that was made here, like a copy of a chat. False when they changed their mind. */
  saveText: (text: string, name: string, mimeType: string) => Promise<boolean>;
  /** In the program the computer has for it. Only in the installed app. */
  openFile: (url: string, name: string) => Promise<void>;
  /** The installed app: files can be opened, not only saved. */
  opensFiles: boolean;
  hideNotice: () => void;
  setSlowMo: (slowMo: boolean) => void;
  toggleSlowMo: () => void;
  setRightDrawer: (drawer: RightDrawerTab) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setBackupModalOpen: (open: boolean) => void;
  setUpdateModalOpen: (open: boolean) => void;
  setLightboxMediaId: (mediaId: string | null) => void;
  setReading: (file: { url: string; name: string } | null) => void;

  playVoiceNote: (messageId: string) => void;
  pauseVoiceNote: () => void;
  toggleVoicePlayback: (messageId: string) => void;
  seekVoiceNote: (progress: number) => void;
  /** At its end: the next one, when somebody sent several and it wasn't heard yet. */
  finishVoiceNote: () => void;
  stopVoiceNote: () => void;
  /** Its sound isn't there yet: it plays, and stands still. */
  holdVoiceNote: () => void;
  /** The sound goes on, from here. */
  /** How long the sound really is; WhatsApp gives whole seconds, and the bar would run ahead of it. */
  voiceLasts: (ms: number) => void;
  voiceGoesOn: (atMs: number) => void;
  /** Which voice message can be seen, of the one that plays. */
  setVoiceInView: (messageId: string | null) => void;
  /** For all that have no speed of their own. */
  /** Looks where sound is played now; headphones come and go. */
  findSpeaker: () => void;
  /** Turns other programs down, or gives them back. */
  quietOthers: (on: boolean) => void;
  setSoundDelay: (ms: number) => void;
  setMicReady: (on: boolean) => void;
  setVoiceSpeedForAll: (speed: VoiceSpeed) => void;
  /** The next speed, for this message alone. */
  cycleVoiceSpeed: (message: MessageRecord) => void;
  /** After a speed was changed: the message that plays takes its new one. */
  refreshVoiceSpeed: () => void;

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

const NOTHING_BEGUN: Pick<ComposerState, 'mode' | 'targetMessage'> = { mode: 'idle', targetMessage: null };

function createInitialDataState() {
  return {
    initialized: false,
    accounts: [] as AccountSummary[],
    activeAccountId: null as AccountId | null,
    chats: [] as ChatSummary[],
    /** False until the list was asked for once: empty means nothing before that. */
    chatsKnown: false,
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
    reading: null as { url: string; name: string } | null,
    listHidden: false,
    demo: false,
    startError: null as string | null,
    linking: null as { accountId?: AccountId } | null,
    link: { phase: 'idle' } as LinkState,
    olderByChat: {} as Record<ChatId, string | undefined>,
    editingPhoto: null as PhotoToEdit | null,
    forwarding: null as MessageRecord[] | null,
    selected: null as MessageId[] | null,
    newFrom: null as NewFrom | null,
    sentFrom: null as { chatId: ChatId } | null,
    found: null as { chatId: ChatId; query: string; messageId?: MessageId } | null,
    question: null as Question | null,
    infoFor: null as MessageRecord | null,
    face: null as { name: string; url: string } | null,
    starting: 'app' as StartStep | null,
    stickerCard: null as StickerShown | null,
    personCard: null as { id: string; name: string } | null,
    joining: null as string | null,
    channels: null as Channel[] | null,
    lookedChannel: null as Channel | null,
    openChannel: null as string | null,
    chatCovered: false,
    chatCalled: 0,
    statuses: [] as StatusPerson[],
    watching: null as { personId: string; postId?: string } | null,
    postingStatus: false,
    infoNow: null as MessageInfo | null,
    reactedTo: null as LannerState['reactedTo'],
    call: null as Call | null,
    chatTags: { labels: [] as string[], favorites: false },
    notice: null as Notice | null,
    savingFiles: [] as string[],
    opensFiles: false,
    takenBack: {} as Record<string, MessageRecord>,
    openCommunities: savedOpenCommunities(),
    movedRows: savedMoves(),
    composer: {
      mode: 'idle' as ComposerMode,
      targetMessage: null as MessageRecord | null,
      draftByChat: {} as Record<string, string>,
    },
    voicePlayback: {
      ...NO_VOICE,
      speed: 1 as VoiceSpeed,
      moved: 0,
    } as VoicePlaybackState,
    voiceSpeeds: savedVoiceSpeeds(),
    speaker: { name: '', bluetooth: false } as Speaker,
    soundDelays: savedSoundDelays(),
    micReady: savedMicReady(),
    sounds: savedSounds(),
    uploads: {} as Record<string, number>,
    downloads: {} as Record<string, number | null>,
    voiceInView: null as string | null,
    heardVoice: {} as Record<string, true>,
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
/** Chats whose saved draft was put into the box, or written over: from then on the box is right. */
const draftsTaken = new Set<string>();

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
  scope: 'me' | 'everyone';
  accountId: AccountId;
  chatId: ChatId;
  original: MessageRecord;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * How long WhatsApp takes a message back from everyone. Reports say two days and
 * some hours; WhatsApp doesn't give a number, so this stays under it.
 */
const FOR_EVERYONE_MS = 48 * 60 * 60 * 1000;

export function canDeleteForEveryone(message: MessageRecord): boolean {
  return message.fromMe && !message.deleted && Date.now() - Date.parse(message.createdAt) < FOR_EVERYONE_MS;
}

/** WhatsApp takes a change for 15 minutes; a later one would only be seen here. */
export function canEdit(message: MessageRecord): boolean {
  const { fromMe, deleted, kind, body, viewOnce } = message;
  const words = kind === 'text' || ((kind === 'image' || kind === 'video' || kind === 'document' || kind === 'audio') && body !== '');
  return fromMe && !deleted && !viewOnce && words && Date.now() - Date.parse(message.createdAt) < 15 * 60_000;
}

function tellKept(kept: { id: string; name: string } | null): void {
  if (!kept) return;
  const name = kept.name.length > 40 ? `${kept.name.slice(0, 24)}…${kept.name.slice(-12)}` : kept.name;
  const { showNotice } = useLannerStore.getState();
  showNotice(`Saved ${name}`, undefined, {
    label: 'Show in folder',
    run: () =>
      void activeTransport?.showKept?.({ id: kept.id }).catch(() => showNotice('The file isn’t there any more')),
  });
}

/** Where a message that was taken back is kept, one account apart from the other. */
export const takenBackKey = (accountId: AccountId | null, messageId: MessageId) => `${accountId}/${messageId}`;

/** Something pressed that didn't work is said: otherwise a chat seems muted, or a vote given, that isn't. */
const orSay =
  <A extends unknown[]>(run: (...args: A) => Promise<void>) =>
  (...args: A): Promise<void> =>
    run(...args).catch(() => useLannerStore.getState().showNotice(NOT_DONE));
export const NOT_DONE = 'That didn’t work. Check your connection and try again.';

/** What it takes to send the same thing once more. */
function asOutgoing(m: MessageRecord): OutgoingMessage {
  return {
    kind: m.kind as OutgoingMessage['kind'],
    body: m.body,
    media: m.media && { ...m.media, mediaId: undefined },
    voiceNote: m.voiceNote && { ...m.voiceNote, mediaId: undefined, listened: false },
    poll: m.poll && {
      question: m.poll.question,
      options: m.poll.options.map((o) => o.label),
      multiSelect: m.poll.multiSelect,
    },
    link: m.link,
    // The names in it are the ones saved here. With these they go out as numbers. Not "all": that is another group
    mentions: m.mentions?.filter((one) => one.id !== 'all'),
  };
}

/**
 * Deleted for me: gone on screen, told to WhatsApp once the time for undo is
 * over. Deleting for everyone never waits, or it could still be read.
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
    scope: pending.scope,
  });
}

function commitAllDeletes(): void {
  for (const id of [...pendingDeletes.keys()]) void commitDelete(id).catch(() => {});
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', commitAllDeletes);
}

const withDeletes = (items: MessageRecord[]): MessageRecord[] =>
  items.map((m) =>
    pendingDeletes.has(m.id) ? { ...m, deleted: true, deletedScope: pendingDeletes.get(m.id)!.scope } : m,
  );

/** What is heard about a chat's messages while its list is being read: the answer may be older than that. */
const readings = new Set<{ chatId: ChatId; heard: Map<MessageId, MessageRecord>; status: Map<MessageId, MessageRecord['status']> }>();
/** Reactions on their way to WhatsApp: what is wanted, and what it knows. Null is none. */
const reacting = new Map<string, { want: string | null; known: string | null }>();
const withMine = (m: MessageRecord, emoji: string | null): MessageRecord => ({
  ...m,
  reactions: [
    ...m.reactions.filter((r) => !r.fromMe),
    ...(emoji ? [m.reactions.find((r) => r.fromMe && r.emoji === emoji) ?? { emoji, senderId: 'me', fromMe: true, updatedAt: new Date().toISOString() }] : []),
  ],
});

const heardOf = (chatId: ChatId, m: MessageRecord) => readings.forEach((r) => r.chatId === chatId && r.heard.set(m.id, m));

/** Reads a chat's messages, and gives a way to put them together with what is on screen by then. */
async function readMessages(transport: Transport, input: { accountId: AccountId; chatId: ChatId; limit: number }) {
  const reading = { chatId: input.chatId, heard: new Map<MessageId, MessageRecord>(), status: new Map<MessageId, MessageRecord['status']>() };
  readings.add(reading);
  try {
    const { items, prevCursor } = await transport.listMessages(input);
    return {
      done: () => readings.delete(reading),
      /** The new list, and where the older ones go on. */
      onto: (now: MessageRecord[] = [], older?: string): { list: MessageRecord[]; older?: string } => {
        const first = items[0]?.createdAt ?? '';
        const fresh = items.map((m) => {
          const one = reading.heard.get(m.id) ?? m;
          const status = reading.status.get(m.id);
          return status ? { ...one, status } : one;
        });
        const there = new Set(items.map((m) => m.id));
        for (const m of now) if (!there.has(m.id) && m.fromMe && m.status === 'sending') reading.heard.set(m.id, m);
        // Older than all of the page, it stands further up, with those that aren't loaded
        let list = fresh;
        for (const m of reading.heard.values()) if (!there.has(m.id) && (m.status === 'sending' || !prevCursor || m.createdAt >= first)) list = byTime(list, m);
        // Loaded further up: that stays, as long as the two pieces meet
        const meet = items.length ? now.findIndex((m) => m.id === items[0]!.id) : -1;
        const once = new Set(list.map((m) => m.id));
        // Without older ones the page is the whole chat: what stands above it was cleared on the phone
        return meet > 0 && prevCursor ? { list: withDeletes([...now.slice(0, meet).filter((m) => !once.has(m.id)), ...list]), older } : { list: withDeletes(list), older: prevCursor };
      },
    };
  } catch (error) {
    readings.delete(reading);
    throw error;
  }
}

/** What is heard about chats while a list of them is being read, by the same rule. Null: it is gone. */
const chatReadings = new Set<{ accountId: AccountId; heard: Map<ChatId, ChatSummary | null>; status: Map<MessageId, MessageRecord['status']> }>();
/** What didn't go out and stands in the box again, per account and chat: the next one that fails goes after it. */
const cameBack = new Map<string, string>();
/** Counts the chats that went away. */
let removals = 0;
const heardOfChat = (accountId: AccountId, id: ChatId, chat: ChatSummary | null) =>
  chatReadings.forEach((r) => r.accountId === accountId && r.heard.set(id, chat));

async function readChats(transport: Transport, input: { accountId: AccountId; filter: ChatFilter }): Promise<ChatSummary[]> {
  const reading = { accountId: input.accountId, heard: new Map<ChatId, ChatSummary | null>(), status: new Map<MessageId, MessageRecord['status']>() };
  const ticks = (c: ChatSummary): ChatSummary => {
    const status = c.lastMessage && reading.status.get(c.lastMessage.id);
    return status ? { ...c, lastMessage: { ...c.lastMessage!, status } } : c;
  };
  chatReadings.add(reading);
  try {
    const { items } = await transport.listChats(input);
    if (reading.heard.size === 0) return reading.status.size === 0 ? items : items.map(ticks);
    const there = new Set(items.map((c) => c.id));
    const news = [...reading.heard.values()].filter(
      (c): c is ChatSummary => c !== null && matchesChatFilter(c, input.filter) && (!c.isNew || there.has(c.id)),
    );
    return sortChats([...items.filter((c) => !reading.heard.has(c.id)), ...news].map(ticks));
  } finally {
    chatReadings.delete(reading);
  }
}

/** Puts a message where its time says; of the same time, what came first stands first. */
function byTime(list: MessageRecord[], message: MessageRecord): MessageRecord[] {
  const at = Date.parse(message.createdAt);
  let i = list.length;
  while (i > 0 && Date.parse(list[i - 1]!.createdAt) > at) i -= 1;
  return [...list.slice(0, i), message, ...list.slice(i)];
}

const FIRST_PAGE = 80;
/** As many as the engine gives at once. */
const MOST_AT_ONCE = 200;

export interface NewFrom {
  chatId: ChatId;
  /** The first of them. */
  id: MessageId;
  count: number;
  /** Seen: what comes in later, behind other windows, begins a new line. */
  seen: boolean;
}

/** The line above the last `unread` that came in. None when more are new than are loaded. */
function newFromOf(chatId: ChatId, unread: number, messages: MessageRecord[] | undefined, more: boolean): NewFrom | null {
  if (!messages || unread <= 0) return null;
  let first: MessageRecord | undefined;
  let count = 0;
  let ended = !more;
  for (let i = messages.length - 1; i >= 0 && count < unread; i -= 1) {
    const m = messages[i]!;
    // Whoever has answered has read what is above
    if (m.fromMe) {
      ended = true;
      break;
    }
    if (m.kind === 'system' || (m.deleted && m.deletedScope === 'me')) continue;
    first = m;
    count += 1;
  }
  return first && (count === unread || ended) ? { chatId, id: first.id, count, seen: isLooking() } : null;
}
const OLDER_PAGE = 120;
const loadingOlder = new Map<string, Promise<void>>();

/** Not into a recording, a call or a voice message. */
function sound(name: Sound): void {
  const s = useLannerStore.getState();
  if (s.sounds[name] && (name === 'sent' || s.composer.mode !== 'voice') && !s.call && !s.voicePlayback.isPlaying) playSound(name);
}

/** Sounds that wait for their message's bubble: both start together. */
const withBubble = new Map<string, Sound>();

/** The list calls it as the bubble begins to move. */
export function bubbleComes(messageId: string): void {
  const name = withBubble.get(messageId);
  if (name && withBubble.delete(messageId)) sound(name);
}

/** Is somebody in front of this window? */
export const isLooking = () => typeof document === 'undefined' || (!document.hidden && document.hasFocus());

/** Is somebody looking at the open chat? */
const seesChat = (s: Pick<LannerState, 'chatCovered'>) => isLooking() && !s.chatCovered;

/** A look at another window isn't leaving. */
const LEFT_AFTER = 10_000;
let leaving: ReturnType<typeof setTimeout> | undefined;

/** Online is only who is in front of the window: the phone stays silent while a linked device is online. */
function tellLooking() {
  clearTimeout(leaving);
  const tell = (on: boolean) => void activeTransport?.setLooking({ on }).catch(() => {});
  if (isLooking()) tell(true);
  else leaving = setTimeout(() => tell(false), LEFT_AFTER);
}
if (typeof window !== 'undefined') {
  window.addEventListener('blur', tellLooking);
  document.addEventListener('visibilitychange', tellLooking);
}

/** Who types says so again every few seconds. Without that they stopped, even if nobody said so. */
const TYPING_LASTS = 25_000;
const typingEnds = new Map<string, ReturnType<typeof setTimeout>>();

// What came in while it was behind others is read once somebody is back
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => {
    tellLooking();
    const now = useLannerStore.getState();
    const { activeChatId, markChatRead, initialized } = now;
    if (initialized && activeChatId && !now.chatCovered && (chatOf(now, activeChatId)?.unreadCount ?? 0) > 0) {
      void markChatRead(activeChatId).catch(() => {});
    }
    useLannerStore.setState((s) => (s.newFrom && !s.newFrom.seen && !s.chatCovered ? { newFrom: { ...s.newFrom, seen: true } } : s));
  });
}

let noticeSeq = 0;

/** As WhatsApp's own look, so that a message keeps it from the key press on. */
/** What is known of a file's way here belongs to one time only. */
const comingKey = (accountId: AccountId | null, messageId: MessageId) => `${accountId} ${messageId}`;

/** How far a file is that comes in for the account in front: undefined when nothing was fetched, null when it didn't come. */
export const comingOf = (s: Pick<LannerState, 'activeAccountId' | 'downloads'>, messageId: MessageId) =>
  s.downloads[comingKey(s.activeAccountId, messageId)];

/** The same in words for a window that waits for it: ", 43%", or nothing. */
export const comingWords = (s: Pick<LannerState, 'activeAccountId' | 'downloads'>, messageId?: MessageId | null) => {
  const at = messageId ? comingOf(s, messageId) : undefined;
  return at && at < 100 ? `, ${at}%` : '';
};

const newMessageId = () =>
  `3EB0${[...crypto.getRandomValues(new Uint8Array(9))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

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
    throw new Error('The engine isn’t there yet');
  }
  return activeTransport;
}

export const useLannerStore = create<LannerState>((set, get) => {
  /** A group that came back from a change; nothing when another account is in front by now. */
  const keepGroup = (accountId: AccountId, result: GroupResult): GroupResult | null => {
    if (get().activeAccountId !== accountId) return null;
    const { chat } = result;
    if (chat) set((prev) => ({ chatDetailsById: { ...prev.chatDetailsById, [chat.id]: chat } }));
    return result;
  };

  const handleTransportEvent = (event: TransportEvent): void => {
    const state = get();

    switch (event.type) {
      case 'account.connection': {
        if (event.state === 'connected') askAgain();
        set((prev) => ({
          accounts: prev.accounts.map((acc) =>
            acc.id === event.accountId
              ? { ...acc, connectionState: event.state, problem: event.reason }
              : acc,
          ),
          // Without a connection nobody tells who leaves
          ...(event.state !== 'connected' && event.accountId === prev.activeAccountId
            ? {
                chats: prev.chats.some((c) => c.presence === 'online') ? prev.chats.map(notOnline) : prev.chats,
                chatDetailsById: Object.fromEntries(Object.entries(prev.chatDetailsById).map(([id, c]) => [id, notOnline(c)])),
              }
            : {}),
        }));
        return;
      }

      case 'account.updated': {
        set((prev) => ({
          accounts: prev.accounts.some((acc) => acc.id === event.account.id)
            ? prev.accounts.map((acc) => (acc.id === event.account.id ? event.account : acc))
            : [...prev.accounts, event.account],
        }));
        return;
      }

      case 'account.removed': {
        const accounts = state.accounts.filter((a) => a.id !== event.accountId);
        draftsByAccount.delete(event.accountId);
        set({ accounts });
        if (state.activeAccountId !== event.accountId) return;
        if (accounts[0]) void get().switchAccount(accounts[0].id);
        else {
          accountSwitchSeq += 1;
          get().stopVoiceNote();
          set({ activeAccountId: null, activeChatId: null, chats: [], messagesByChat: {}, chatDetailsById: {}, mediaByChat: {}, rightDrawer: null });
        }
        return;
      }

      case 'link.changed': {
        const { link } = event;
        set({ link });
        if (link.phase === 'done' && link.accountId) {
          const { accountId } = link;
          if (state.activeAccountId !== accountId) void get().switchAccount(accountId);
          // Long enough to be read
          window.setTimeout(() => {
            if (get().link === link) set({ linking: null, link: { phase: 'idle' } });
          }, 1400);
        }
        return;
      }

      case 'channels.changed': {
        if (event.accountId !== state.activeAccountId) return;
        // Nothing is asked for before their page was open once
        if (state.channels) void state.refreshChannels().catch(() => {});
        if (state.openChannel) void state.loadPosts(state.openChannel).catch(() => {});
        return;
      }

      case 'status.changed': {
        if (event.accountId === state.activeAccountId) void state.refreshStatuses().catch(() => {});
        return;
      }

      case 'chats.changed': {
        if (!event.accountId || event.accountId === state.activeAccountId) readAgain();
        return;
      }

      case 'chat.updated': {
        heardOfChat(event.accountId, event.chat.id, event.chat);
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        set((prev) => {
          // One without a word in it isn't in the list, unless it was just opened
          const shouldInclude =
            matchesChatFilter(event.chat, prev.chatFilter) &&
            (!event.chat.isNew || prev.chats.some((c) => c.id === event.chat.id));
          const filtered = prev.chats.filter((c) => c.id !== event.chat.id);
          const nextChats = shouldInclude
            ? sortChats([...filtered, event.chat])
            : filtered;

          const existingDetail = prev.chatDetailsById[event.chat.id];
          const nextDetails: Record<ChatId, ChatDetails> = existingDetail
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

      case 'call.changed': {
        const { call } = event;
        set({ call });
        // How it ended can be read for a moment; hung up yourself, it goes at once
        if (call.state === 'ended') {
          window.setTimeout(
            () => {
              if (get().call?.id === call.id) set({ call: null });
            },
            call.endReason === 'hungUp' || call.endReason === 'declined' ? 350 : 1600,
          );
        }
        return;
      }

      case 'chat.removed': {
        heardOfChat(event.accountId, event.chatId, null);
        removals += 1;
        if (event.accountId !== state.activeAccountId) return;
        set((prev) => {
          const without = <T>(map: Record<ChatId, T>) => {
            const next = { ...map };
            delete next[event.chatId];
            return next;
          };
          const open = prev.activeChatId === event.chatId;
          return {
            chats: prev.chats.filter((c) => c.id !== event.chatId),
            messagesByChat: without(prev.messagesByChat),
            chatDetailsById: without(prev.chatDetailsById),
            mediaByChat: without(prev.mediaByChat),
            ...(prev.voicePlayback.note?.chatId === event.chatId && { voicePlayback: { ...prev.voicePlayback, ...NO_VOICE } }),
            ...(open ? { activeChatId: null, rightDrawer: null, selected: null } : {}),
          };
        });
        return;
      }

      case 'typing.changed': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        const { chatId, participantName: name, state: now } = event;
        const id = event.participantId ?? chatId;
        const key = `${chatId} ${id}`;
        clearTimeout(typingEnds.get(key));
        typingEnds.delete(key);
        const writes = now === 'typing' || now === 'recording';
        if (writes && event.chatId === state.activeChatId && state.sounds.here && isLooking()) readySounds();
        if (writes) {
          const end = () =>
            set((prev) => ({ typingByChat: { ...prev.typingByChat, [chatId]: withoutTypist(prev.typingByChat[chatId], id) } }));
          typingEnds.set(key, setTimeout(end, TYPING_LASTS));
        }
        set((prev) => {
          const rest = withoutTypist(prev.typingByChat[chatId], id);
          // Of the person the chat is with, not of somebody in a group
          const { lastSeenAt } = event;
          const seen = { presence: writes ? ('online' as const) : now, ...(lastSeenAt ? { lastSeenAt } : {}) };
          // An open chat can be outside the list: in the archive, or left out by the filter
          const details = prev.chatDetailsById[chatId];
          return {
            ...(id === chatId
              ? {
                  chats: prev.chats.map((c) => (c.id === chatId ? { ...c, ...seen } : c)),
                  ...(details ? { chatDetailsById: { ...prev.chatDetailsById, [chatId]: { ...details, ...seen } } } : {}),
                }
              : {}),
            typingByChat: {
              ...prev.typingByChat,
              [chatId]: writes
                ? { participantName: name, state: now, people: [{ id, name, state: now }, ...(rest?.people ?? [])] }
                : rest,
            },
          };
        });
        return;
      }

      case 'message.created': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        heardOf(event.chatId, event.message);
        const heard =
          !event.message.fromMe &&
          event.message.kind !== 'system' &&
          event.chatId === state.activeChatId &&
          seesChat(state) &&
          Date.now() - Date.parse(event.message.createdAt) < 60_000 &&
          state.messagesByChat[event.chatId]?.every((m) => m.id !== event.message.id) &&
          beginsTurn(state.messagesByChat[event.chatId]?.at(-1), false) &&
          !chatOf(state, event.chatId)?.isMuted;
        if (heard) withBubble.set(event.message.id, 'here');
        set((prev) => {
          const current = prev.messagesByChat[event.chatId];
          // What they were writing is here, even if nobody says that they stopped
          const { fromMe, senderId, senderName } = event.message;
          const typing = prev.typingByChat[event.chatId];
          const group = chatOf(prev, event.chatId)?.isGroup;
          const typingByChat =
            typing && !fromMe
              ? { ...prev.typingByChat, [event.chatId]: group ? withoutTypist(typing, senderId, senderName) : null }
              : prev.typingByChat;
          const shown = current?.find((m) => m.id === event.message.id);
          if (current && shown?.fromMe && shown.status === 'sending') {
            // Its picture is on screen from this window: not a second time from the engine while it is on its way
            const { media } = event.message;
            const { fullUrl, thumbUrl } = shown.media ?? {};
            const now = media && fullUrl?.startsWith('blob:') ? { ...event.message, media: { ...media, fullUrl, thumbUrl: thumbUrl ?? media.thumbUrl } } : event.message;
            return { messagesByChat: { ...prev.messagesByChat, [event.chatId]: now.createdAt === shown.createdAt ? current.map((m) => (m === shown ? now : m)) : byTime(current.filter((m) => m !== shown), now) } };
          }
          if (!current || shown) {
            return typingByChat === prev.typingByChat ? prev : { typingByChat };
          }
          const behind = !fromMe && event.message.kind !== 'system' && event.chatId === prev.activeChatId && !seesChat(prev);
          const line = prev.newFrom?.chatId === event.chatId && !prev.newFrom.seen ? prev.newFrom : null;
          const list = byTime(current, event.message);
          // It may be older than the one the line stands above
          const above = line && list.findIndex((m) => m.id === event.message.id) < list.findIndex((m) => m.id === line.id);
          return {
            typingByChat,
            messagesByChat: { ...prev.messagesByChat, [event.chatId]: list },
            ...(behind && {
              newFrom: line ? { ...line, id: above ? event.message.id : line.id, count: line.count + 1 } : { chatId: event.chatId, id: event.message.id, count: 1, seen: false },
            }),
          };
        });

        // Not while the window is somewhere behind: nobody has seen it then
        if (!event.message.fromMe && event.chatId === state.activeChatId && seesChat(state)) {
          const transport = activeTransport;
          if (transport) {
            void transport
              .markRead({ accountId: event.accountId, chatId: event.chatId })
              .catch(() => {});
          }
        }

        // Your own too: it may come from the phone or another computer
        // Another chat's list is read when that chat is opened
        if (event.chatId === state.activeChatId && (event.message.media || event.message.voiceNote || URL_TEST_REGEX.test(event.message.body))) {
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
        const wish = reacting.get(`${event.accountId} ${event.message.id}`);
        const message = wish ? withMine(event.message, wish.want) : event.message;
        heardOf(event.chatId, message);
        const before = state.messagesByChat[event.chatId]?.find((m) => m.id === message.id);
        set((prev) => {
          const current = prev.messagesByChat[event.chatId];
          if (!current) {
            return prev;
          }
          return {
            messagesByChat: {
              ...prev.messagesByChat,
              // It gets its real time when it leaves: a file may have been hours on its way
              [event.chatId]:
                before && before.createdAt !== message.createdAt
                  ? byTime(current.filter((m) => m.id !== message.id), message)
                  : current.map((m) => (m.id === message.id ? message : m)),
            },
          };
        });
        if (message.status === 'failed' && before && before.status !== 'failed') sound('failed');
        // Another file, a sharper one, or the same with another caption
        const { media } = message;
        if (activeTransport && media && event.chatId === state.activeChatId && (before?.media?.mediaId !== media.mediaId || before?.media?.sizeBytes !== media.sizeBytes || before?.media?.caption !== media.caption)) {
          void refreshChatMetaAndMedia(activeTransport, event.accountId, event.chatId);
        }
        return;
      }

      case 'message.deleted': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        heardOf(event.chatId, event.message);
        set((prev) => {
          const current = prev.messagesByChat[event.chatId];
          if (!current) {
            return prev;
          }
          const files = prev.mediaByChat[event.chatId];
          return {
            // Its photo goes from the chat's files too, and from the viewer
            ...(files?.some((f) => f.messageId === event.messageId) && { mediaByChat: { ...prev.mediaByChat, [event.chatId]: files.filter((f) => f.messageId !== event.messageId) } }),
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

      case 'message.info': {
        if (event.accountId === state.activeAccountId && state.infoFor?.id === event.messageId) {
          set({ infoNow: event.info });
        }
        return;
      }

      case 'message.progress': {
        if (event.incoming) {
          // Of every account: the end of one must not be missed while another is in front
          const key = comingKey(event.accountId, event.messageId);
          set((prev) => ({ downloads: { ...prev.downloads, [key]: event.error ? null : event.progress } }));
          return;
        }
        if (event.accountId === state.activeAccountId) set((prev) => ({ uploads: { ...prev.uploads, [event.messageId]: event.progress } }));
        return;
      }

      case 'message.status': {
        if (event.accountId !== state.activeAccountId) {
          return;
        }
        readings.forEach((r) => r.chatId === event.chatId && r.status.set(event.messageId, event.status));
        chatReadings.forEach((r) => r.accountId === event.accountId && r.status.set(event.messageId, event.status));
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

      case 'chat.open': {
        void (async () => {
          if (get().activeAccountId !== event.accountId) await get().switchAccount(event.accountId);
          if (get().activeAccountId !== event.accountId) return;
          get().callChat();
          await get().selectChat(event.chatId);
        })();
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

  /** A lot has changed at once: the list and the open chat are read again, once a second at most. */
  let readAgainTimer = 0;
  const readAgain = () => {
    if (readAgainTimer) return;
    readAgainTimer = window.setTimeout(() => {
      readAgainTimer = 0;
      const { activeAccountId: accountId, activeChatId: chatId, chatFilter: filter, messagesByChat } = get();
      const transport = activeTransport;
      if (!transport || !accountId) return;
      const seq = accountSwitchSeq;
      const same = () => seq === accountSwitchSeq && get().activeAccountId === accountId;
      readChats(transport, { accountId, filter }).then(
        (chats) => {
          if (same() && get().chatFilter === filter) set({ chats });
        },
        () => {},
      );
      if (!chatId) return;
      const limit = Math.min(MOST_AT_ONCE, Math.max(FIRST_PAGE, messagesByChat[chatId]?.length ?? 0));
      readMessages(transport, { accountId, chatId, limit }).then(
        (page) => {
          page.done();
          if (!same() || !get().messagesByChat[chatId]) return;
          set((prev) => {
            const { list, older } = page.onto(prev.messagesByChat[chatId], prev.olderByChat[chatId]);
            return { messagesByChat: { ...prev.messagesByChat, [chatId]: list }, olderByChat: { ...prev.olderByChat, [chatId]: older } };
          });
          void refreshChatMetaAndMedia(transport, accountId, chatId);
        },
        () => {},
      );
    }, 1000);
  };

  const refreshChatMetaAndMedia = async (
    transport: Transport,
    accountId: AccountId,
    chatId: ChatId,
  ): Promise<void> => {
    const reqAccountSeq = accountSwitchSeq;
    const removed = removals;
    try {
      const [details, mediaRes] = await Promise.all([
        transport.getChat({ accountId, chatId }),
        transport.listMedia({ accountId, chatId }),
      ]);
      if (
        reqAccountSeq !== accountSwitchSeq ||
        get().activeAccountId !== accountId ||
        // Asked for before it went away
        (removed !== removals && !chatOf(get(), chatId))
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

  /** What was written before the program was closed. */
  const takeSavedDraft = (accountId: AccountId, saved: ChatSummary | undefined) => {
    if (!saved || draftsTaken.has(`${accountId} ${saved.id}`)) return;
    const { id, draftText } = saved;
    if (!draftText) return;
    draftsTaken.add(`${accountId} ${id}`);
    if (get().composer.draftByChat[id] !== undefined) return;
    set((prev) => {
      const draftByChat = { ...prev.composer.draftByChat, [id]: draftText };
      draftsByAccount.set(accountId, draftByChat);
      return { composer: { ...prev.composer, draftByChat } };
    });
  };

  const loadChatData = async (
    transport: Transport,
    accountId: AccountId,
    chatId: ChatId,
  ): Promise<void> => {
    const reqChatSeq = ++chatLoadSeq;
    const reqAccountSeq = accountSwitchSeq;
    // The new ones and a few before them, so the line above the first can be shown
    const unread = chatOf(get(), chatId)?.unreadCount ?? 0;
    const limit = Math.min(MOST_AT_ONCE, Math.max(FIRST_PAGE, unread + 20));
    const page = readMessages(transport, { accountId, chatId, limit });
    const [messagesRes, details, mediaRes] = await Promise.all([
      page,
      transport.getChat({ accountId, chatId }),
      // An extra: the chat opens without it
      transport.listMedia({ accountId, chatId }).catch(() => null),
    ]).finally(() => void page.then((p) => p.done(), () => {}));

    // Guard against stale async completion after account switch or newer chat selection
    if (
      reqChatSeq !== chatLoadSeq ||
      reqAccountSeq !== accountSwitchSeq ||
      get().activeAccountId !== accountId ||
      get().activeChatId !== chatId
    ) {
      return;
    }

    // Left out of the list by its filter, it is only known now
    takeSavedDraft(accountId, details);
    const { list, older } = messagesRes.onto(get().messagesByChat[chatId], get().olderByChat[chatId]);
    set((prev) => ({
      messagesByChat: { ...prev.messagesByChat, [chatId]: list },
      olderByChat: { ...prev.olderByChat, [chatId]: older },
      chatDetailsById: {
        ...prev.chatDetailsById,
        [chatId]: details,
      },
      mediaByChat: {
        ...prev.mediaByChat,
        [chatId]: mediaRes?.items ?? prev.mediaByChat[chatId] ?? [],
      },
      ...(details.unreadCount > 0 && { newFrom: newFromOf(chatId, details.unreadCount, list, Boolean(older)) }),
    }));

    if (details.unreadCount > 0 || details.markedUnread) {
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
        if (!activeTransport) {
          const opened = await openTransport();
          if (myInitSeq !== initSeq) {
            opened.destroy();
            return;
          }
          activeTransport = opened;
        }
        const transport = activeTransport;
        activeUnsubscribe = transport.subscribe(handleTransportEvent);

        applyThemeToDocument(get().theme);

        set({ starting: 'connect' });
        await transport.connect();
        if (myInitSeq !== initSeq) {
          return;
        }

        set({ starting: 'accounts' });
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
          demo: Boolean(transport.demo),
          opensFiles: Boolean(transport.openFile),
          startError: null,
        });
        tellLooking();

        set({ starting: firstAccountId ? 'chats' : null });
        if (firstAccountId) {
          await get().switchAccount(firstAccountId);
        }
      };

      const promise = runInit().catch((error: unknown) => {
        if (myInitSeq === initSeq) set({ startError: error instanceof Error ? error.message : String(error) });
        throw error;
      }).finally(() => {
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
        chatsKnown: false,
        chatFilter: 'all',
        chatSearchQuery: '',
        messagesByChat: {},
        olderByChat: {},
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
        selected: null,
        newFrom: null,
        sentFrom: null,
        found: null,
        question: null,
        infoFor: null,
        face: null,
        stickerCard: null,
        personCard: null,
        statuses: [],
        joining: null,
        channels: null,
        lookedChannel: null,
        openChannel: null,
        watching: null,
        postingStatus: false,
        reactedTo: null,
        chatTags: { labels: [], favorites: false },
        composer: {
          mode: 'idle',
          targetMessage: null,
          draftByChat: restoredDrafts,
        },
        voicePlayback: {
          ...prevState.voicePlayback,
          ...NO_VOICE,
        },
      });

      // Nobody waits for the backups to see their chats
      void transport.listBackups({ accountId }).then(
        (backups) => reqAccountSeq === accountSwitchSeq && get().activeAccountId === accountId && set({ backups }),
        () => {},
      );
      const chats = await readChats(transport, { accountId, filter: 'all' });

      if (
        reqAccountSeq !== accountSwitchSeq ||
        get().activeAccountId !== accountId
      ) {
        return;
      }

      // Real chats are opened by the person: opening one also marks it as read
      const firstChat = transport.demo ? (chats[0] ?? null) : null;

      set({
        chats,
        chatsKnown: true,
        starting: null,
        activeChatId: firstChat?.id ?? null,
      });

      if (firstChat) {
        await loadChatData(transport, accountId, firstChat.id);
      }
    },

    openLinking: (accountId) => {
      set({ linking: { accountId }, link: { phase: 'idle' } });
    },

    closeLinking: () => {
      set({ linking: null, link: { phase: 'idle' } });
      void activeTransport?.cancelLink().catch(() => {});
    },

    startLink: async (phoneNumber) => {
      set({ link: { phase: 'starting' } });
      try {
        const link = await ensureTransport().startLink({ accountId: get().linking?.accountId, phoneNumber });
        // The first code can be quicker than the answer
        if (get().link.phase === 'starting') set({ link });
      } catch (error) {
        set({ link: { phase: 'failed', error: error instanceof Error ? error.message : undefined } });
      }
    },

    unlinkAccount: (accountId) => ensureTransport().unlinkAccount({ accountId }),
    reconnectAccount: (accountId) => ensureTransport().reconnectAccount({ accountId }),
    getQuiet: () => ensureTransport().getQuiet(),
    setQuiet: (on) => ensureTransport().setQuiet({ on }),
    getHidden: () => ensureTransport().getHidden(),
    getDesktopSettings: () => ensureTransport().getDesktopSettings(),
    setDesktopSettings: (change) => ensureTransport().setDesktopSettings(change),
    previewNotification: () => ensureTransport().previewNotification(),
    setHidden: (on) => ensureTransport().setHidden({ on }),

    loadOlder: async (chatId) => {
      const { activeAccountId: accountId, olderByChat } = get();
      const beforeCursor = olderByChat[chatId];
      const key = `${accountId}/${chatId}`;
      if (!accountId || !beforeCursor) return;
      const running = loadingOlder.get(key);
      if (running) return running;
      const load = async () => {
        const page = await ensureTransport().listMessages({ accountId, chatId, beforeCursor, limit: OLDER_PAGE });
        if (get().activeAccountId !== accountId) return;
        set((prev) => {
          const now = prev.messagesByChat[chatId];
          if (!now || prev.olderByChat[chatId] !== beforeCursor) return prev;
          const here = new Set(now.map((m) => m.id));
          return {
            messagesByChat: {
              ...prev.messagesByChat,
              [chatId]: [...withDeletes(page.items).filter((m) => !here.has(m.id)), ...now],
            },
            olderByChat: { ...prev.olderByChat, [chatId]: page.items.length > 0 ? page.prevCursor : undefined },
          };
        });
      };
      const loading = load().finally(() => loadingOlder.delete(key));
      loadingOlder.set(key, loading);
      return loading;
    },

    loadUntil: async (chatId, messageId) => {
      const there = () => Boolean(get().messagesByChat[chatId]?.some((m) => m.id === messageId));
      let still = 0;
      for (let i = 0; i < 60 && !there() && get().olderByChat[chatId]; i += 1) {
        const before = get().olderByChat[chatId];
        await get().loadOlder(chatId).catch(() => {});
        // Once can be somebody else's loading, begun before the list was read anew
        still = get().olderByChat[chatId] === before ? still + 1 : 0;
        if (still === 2) break;
      }
      return there();
    },

    selectChat: async (chatId: ChatId) => {
      flushDraftSave();
      const { activeAccountId } = get();
      if (!activeAccountId) return;

      takeSavedDraft(activeAccountId, chatOf(get(), chatId));

      const transport = ensureTransport();
      const shouldResetTarget =
        get().composer.targetMessage !== null && get().composer.targetMessage!.chatId !== chatId;

      // Somebody's profile belongs to the chat it was opened from
      if (get().activeChatId !== chatId && get().personCard) {
        set((s) => (s.rightDrawer === 'person' ? { rightDrawer: null } : { personCard: null }));
      }

      if (get().activeChatId !== chatId) {
        set((s) => ({
          newFrom: newFromOf(chatId, chatOf(s, chatId)?.unreadCount ?? 0, s.messagesByChat[chatId], Boolean(s.olderByChat[chatId])),
          found: s.found?.chatId === chatId ? s.found : null,
          // A search belongs to the chat it was opened in
          rightDrawer: s.rightDrawer === 'search' ? null : s.rightDrawer,
        }));
      }

      set((prev) => {
        if (!shouldResetTarget) {
          return {
            activeChatId: chatId,
            lightboxMediaId: null,
            selected: null,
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
          selected: null,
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
      const chats = await readChats(transport, { accountId: activeAccountId, filter });
      if (
        reqFilterSeq !== filterSeq ||
        reqAccountSeq !== accountSwitchSeq ||
        get().activeAccountId !== activeAccountId
      ) {
        return;
      }
      set({ chats });
    },

    listEveryChat: async () => {
      const accountId = get().activeAccountId;
      if (!accountId) return [];
      const read = (filter: ChatFilter) => ensureTransport().listChats({ accountId, filter });
      const [all, archived] = await Promise.all([read('all'), read('archived')]);
      return [...all.items, ...archived.items];
    },

    /** Brings the chats forward, over a channel or the list of a narrow window. */
    callChat: () => set((prev) => ({ openChannel: null, chatCalled: prev.chatCalled + 1 })),

    setChatSearchQuery: (query: string) => {
      set({ chatSearchQuery: query });
    },

    searchMessages: async (query: string, chatId?: ChatId, limit?: number) => {
      const { activeAccountId } = get();
      if (!activeAccountId || !query.trim()) {
        return [];
      }
      const transport = ensureTransport();
      const res = await transport.searchMessages({
        accountId: activeAccountId,
        query,
        chatId,
        limit,
      });
      return res.items;
    },

    linkPreview: (url) => ensureTransport().linkPreview({ url }).catch(() => null),

    sendMessage: async (body, options) => {
      const activeAccountId = options?.accountId ?? get().activeAccountId;
      const activeChatId = options?.chatId ?? get().activeChatId;
      if (!activeAccountId || !activeChatId) {
        return null;
      }
      const isOpen = get().activeAccountId === activeAccountId && get().activeChatId === activeChatId;
      // An answer begun in one chat never goes into another
      const composer = options?.from ?? (isOpen ? get().composer : NOTHING_BEGUN);
      /** What is begun since, here or in another chat, stays. */
      const afterwards = (now: ComposerState): Pick<ComposerState, 'mode' | 'targetMessage'> =>
        now.mode === composer.mode && now.targetMessage?.id === composer.targetMessage?.id && (options?.stillThere?.() ?? true) ? NOTHING_BEGUN : { mode: now.mode, targetMessage: now.targetMessage };

      const transport = ensureTransport();

      // If composer is in edit mode, editing the target message updates in place
      if (composer.mode === 'edit' && composer.targetMessage) {
        const wrote = get().composer.draftByChat[activeChatId];
        const edited = await transport.editMessage({
          accountId: activeAccountId,
          chatId: activeChatId,
          messageId: composer.targetMessage.id,
          text: body,
          mentions: options?.mentions,
        });

        // Whoever left, or began something else, has their draft back already
        const { mode, targetMessage, draftByChat } = get().composer;
        const same = get().activeAccountId === activeAccountId && mode === 'edit' && targetMessage?.id === composer.targetMessage.id;
        if (same && draftByChat[activeChatId] !== wrote) {
          // Written on since, or begun again: that is the next change. What nobody touched shows the new text
          const untouched = draftByChat[activeChatId] === targetMessage.body;
          set((prev) => ({
            composer: {
              ...prev.composer,
              targetMessage: edited,
              draftByChat: untouched ? { ...prev.composer.draftByChat, [activeChatId]: edited.body } : prev.composer.draftByChat,
            },
          }));
        } else if (same) {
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
              composer: { ...afterwards(prev.composer), draftByChat: nextDrafts },
            };
          });
        }

        await refreshChatMetaAndMedia(transport, activeAccountId, activeChatId);
        return edited;
      }

      if (get().activeAccountId === activeAccountId) set((s) => ({ sentFrom: { chatId: activeChatId }, newFrom: s.newFrom?.chatId === activeChatId ? null : s.newFrom }));

      const replyToMessageId =
        options?.replyToMessageId ??
        (composer.mode === 'reply' ? composer.targetMessage?.id : undefined);

      // A save still waiting would put the sent text back as a draft
      const heldDraft = options?.keepDraft ? null : takePendingDraftSave();
      const emptyBox = () => {
        if (get().activeAccountId === activeAccountId) {
          set((prev) => {
            const nextDrafts = { ...prev.composer.draftByChat };
            if (!options?.keepDraft) {
              delete nextDrafts[activeChatId];
              cameBack.delete(`${activeAccountId} ${activeChatId}`);
            }
            draftsByAccount.set(activeAccountId, nextDrafts);
            return { composer: { ...afterwards(prev.composer), draftByChat: nextDrafts } };
          });
          return;
        }
        const saved = draftsByAccount.get(activeAccountId);
        if (!options?.keepDraft && saved && activeChatId in saved) {
          const nextSaved = { ...saved };
          delete nextSaved[activeChatId];
          draftsByAccount.set(activeAccountId, nextSaved);
        }
      };

      // It is there with the key press, pale until WhatsApp has it. A recording stays in the box until it is handed over.
      const account = get().accounts.find((a) => a.id === activeAccountId);
      const id = newMessageId();
      const inChat = get().messagesByChat[activeChatId];
      if (beginsTurn(inChat?.at(-1), true)) {
        if (isOpen && inChat) withBubble.set(id, 'sent');
        else sound('sent');
      }
      const early =
        (!options?.kind || options.media) && !options?.voiceNote && !options?.poll &&
        account?.connectionState === 'connected' && get().activeAccountId === activeAccountId && Boolean(get().messagesByChat[activeChatId]);
      if (early) {
        const quoted = composer.targetMessage?.quoted;
        const message: MessageRecord = {
          id,
          chatId: activeChatId,
          accountId: activeAccountId,
          senderId: 'me',
          fromMe: true,
          kind: options?.kind ?? 'text',
          body: body.trim(),
          media: options?.media && { ...options.media, mediaId: id },
          viewOnce: options?.viewOnce ? (options.kind === 'video' ? 'video' : 'photo') : undefined,
          dir: detectTextDirection(body),
          status: 'sending',
          reactions: [],
          isStarred: false,
          mentions: options?.mentions?.length ? options.mentions : undefined,
          replyToMessageId,
          quoted: quoted && quoted.id === replyToMessageId ? quoted : undefined,
          link: options?.link,
          createdAt: new Date().toISOString(),
        };
        set((prev) => ({
          messagesByChat: { ...prev.messagesByChat, [activeChatId]: [...(prev.messagesByChat[activeChatId] ?? []), message] },
        }));
        emptyBox();
      }

      let sent: MessageRecord;
      try {
        sent = await transport.sendMessage({
          clientTempId: id,
          accountId: activeAccountId,
          chatId: activeChatId,
          body,
          kind: options?.kind,
          media: options?.media,
          voiceNote: options?.voiceNote,
          mentions: options?.mentions,
          poll: options?.poll,
          linkUrl: options?.linkUrl,
          viewOnce: options?.viewOnce,
          keepDraft: options?.keepDraft,
          replyToMessageId,
          // A private reply answers a message from the group
          replyToChatId:
            composer.targetMessage?.quoted?.id === composer.targetMessage?.id
              ? composer.targetMessage?.quoted?.chatId
              : undefined,
        });
      } catch (error) {
        withBubble.delete(id);
        sound('failed');
        // The words never left the box, so there is nothing that came back
        if (!early && !options?.keepDraft) cameBack.delete(`${activeAccountId} ${activeChatId}`);
        // It never left: back into the box with it
        if (early && get().activeAccountId === activeAccountId) {
          set((prev) => ({
            messagesByChat: { ...prev.messagesByChat, [activeChatId]: (prev.messagesByChat[activeChatId] ?? []).filter((m) => m.id !== id) },
            composer:
              prev.activeChatId === activeChatId && prev.composer.mode === 'idle'
                ? { ...prev.composer, mode: composer.mode, targetMessage: composer.targetMessage }
                : prev.composer,
          }));
        }
        if (heldDraft && !pendingDraftSave) {
          scheduleDraftSave(
            heldDraft.accountId,
            heldDraft.chatId,
            heldDraft.text,
          );
        }
        throw error;
      }

      // Not a second time: by now something new may be in it
      if (!early) emptyBox();

      // Sending clears the saved draft on the other side
      const kept = options?.keepDraft && get().composer.draftByChat[activeChatId];
      if (kept && get().activeAccountId === activeAccountId) get().setDraft(activeChatId, kept);

      if (sent.media || sent.voiceNote || URL_TEST_REGEX.test(sent.body)) {
        await refreshChatMetaAndMedia(transport, activeAccountId, activeChatId);
      }

      return sent;
    },

    resendMessage: async (chatId, messageId) => {
      const accountId = get().activeAccountId;
      if (!accountId) return;
      const mark = (status: MessageRecord['status']) =>
        set((prev) => ({
          messagesByChat: {
            ...prev.messagesByChat,
            [chatId]: (prev.messagesByChat[chatId] ?? []).map((m) => (m.id === messageId ? { ...m, status } : m)),
          },
        }));
      set((prev) => ({ uploads: { ...prev.uploads, [messageId]: 0 } }));
      mark('sending');
      try {
        await ensureTransport().resendMessage({ accountId, chatId, messageId });
      } catch {
        if (get().activeAccountId === accountId) mark('failed');
        sound('failed');
        get().showNotice('Still not sent. Check your connection and try again.');
      }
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

    deleteMessage: (chatId, messageId, scope = 'everyone') =>
      get().deleteMessages(chatId, [messageId], scope),

    deleteMessages: async (chatId, messageIds, scope) => {
      const { activeAccountId: accountId, messagesByChat, composer } = get();
      if (!accountId) return;
      const originals = (messagesByChat[chatId] ?? []).filter((m) => messageIds.includes(m.id) && !m.deleted);
      if (originals.length === 0) return;
      if (originals.some((m) => m.id === composer.targetMessage?.id)) get().clearComposerTarget();

      const put = (messages: MessageRecord[]) =>
        set((prev) => {
          const current = prev.messagesByChat[chatId];
          if (!current || prev.activeAccountId !== accountId) return prev;
          const changed = new Map(messages.map((m) => [m.id, m]));
          const next = current.map((m) => changed.get(m.id) ?? m);
          const last = next.filter((m) => !(m.deleted && m.deletedScope === 'me')).at(-1);
          return {
            messagesByChat: { ...prev.messagesByChat, [chatId]: next },
            chats: prev.chats.map((c) => (c.id === chatId ? { ...c, lastMessage: last } : c)),
          };
        });
      const refresh = () =>
        activeTransport ? refreshChatMetaAndMedia(activeTransport, accountId, chatId) : undefined;

      put(originals.map((m) => ({ ...m, deleted: true, deletedScope: scope })));
      const ids = new Set(originals.map((m) => m.id));
      const starred = originals.filter((m) => m.isStarred).length;
      set((prev) => {
        const details = prev.chatDetailsById[chatId];
        return {
          mediaByChat: {
            ...prev.mediaByChat,
            [chatId]: (prev.mediaByChat[chatId] ?? []).filter((m) => !ids.has(m.messageId)),
          },
          chatDetailsById:
            starred > 0 && details
              ? {
                  ...prev.chatDetailsById,
                  [chatId]: { ...details, starredCount: details.starredCount - starred },
                }
              : prev.chatDetailsById,
        };
      });
      if (scope === 'everyone') {
        const keep = (list: MessageRecord[], kept: boolean) =>
          set((prev) => {
            const takenBack = { ...prev.takenBack };
            for (const m of list) {
              if (kept) takenBack[takenBackKey(accountId, m.id)] = m;
              else delete takenBack[takenBackKey(accountId, m.id)];
            }
            return { takenBack };
          });
        // A photo, recording or sticker is deleted from the disk with its message: there is nothing left to send again
        keep(originals.filter((m) => !m.viewOnce && !m.media && !m.voiceNote), true);
        const transport = ensureTransport();
        const done = await Promise.allSettled(
          originals.map((m) => transport.deleteMessage({ accountId, chatId, messageId: m.id, scope })),
        );
        const failed = originals.filter((_, i) => done[i]!.status === 'rejected');
        // When it worked the bubble says so; a notice would cover the way back in it
        if (failed.length > 0) {
          put(failed);
          keep(failed, false);
          get().showNotice(
            failed.length > 1
              ? `Couldn’t delete ${failed.length} messages. Others can still see them.`
              : 'Couldn’t delete the message. Others can still see it.',
          );
        }
        await refresh();
        return;
      }
      for (const original of originals) {
        pendingDeletes.set(original.id, {
          accountId,
          chatId,
          original,
          scope,
          timer: setTimeout(() => {
            void commitDelete(original.id)
              .then(refresh)
              .catch(() => {
                put([original]);
                get().showNotice('Couldn’t delete the message. It is back in the chat.');
              });
          }, DELETE_UNDO_MS),
        });
      }
      const many = originals.length > 1;
      get().showNotice(
        `${many ? `${originals.length} messages` : 'Message'} deleted for you`,
        () => {
          const back = originals.filter((m) => pendingDeletes.has(m.id));
          for (const { id } of back) {
            clearTimeout(pendingDeletes.get(id)!.timer);
            pendingDeletes.delete(id);
          }
          put(back);
          void refresh();
        },
      );
    },

    bringBack: async (message) => {
      const { activeAccountId: accountId, takenBack } = get();
      const key = takenBackKey(accountId, message.id);
      const original = takenBack[key];
      if (!accountId || !original) return;
      const keep = (kept: boolean) =>
        set((prev) => {
          const next = { ...prev.takenBack };
          if (kept) next[key] = original;
          else delete next[key];
          return { takenBack: next };
        });
      // At once, so a second press can't do it twice
      keep(false);
      const { chatId, quoted, replyToMessageId } = original;
      if (original.kind === 'text') {
        const answered = quoted
          ? { ...quoted, chatId, quoted }
          : get().messagesByChat[chatId]?.find((m) => m.id === replyToMessageId && !m.deleted);
        if (answered) get().setComposerMode('reply', answered);
        else if (get().composer.mode === 'edit') get().clearComposerTarget();
        const typed = get().composer.draftByChat[chatId];
        get().setDraft(chatId, typed ? `${original.body}\n${typed}` : original.body);
        return;
      }
      try {
        const transport = ensureTransport();
        await transport.sendMessage({
          ...asOutgoing(original),
          accountId,
          chatId,
          forwarded: original.forwarded,
          replyToMessageId,
          replyToChatId: quoted?.chatId,
          keepDraft: true,
        });
        await refreshChatMetaAndMedia(transport, accountId, chatId);
      } catch {
        keep(true);
        get().showNotice('Couldn’t send it again. Try once more.');
      }
    },

    toggleReaction: async (chatId, messageId, emoji) => {
      const accountId = get().activeAccountId;
      if (!accountId) return;
      const transport = ensureTransport();
      const message = get().messagesByChat[chatId]?.find((m) => m.id === messageId);
      if (!message) return void (await transport.toggleReaction({ accountId, chatId, messageId, emoji }));
      // Shown with the press; WhatsApp hears of it after that, and only of the last one when there are many
      const show = (to: string | null) => {
        if (get().activeAccountId !== accountId) return;
        set((prev) => ({
          messagesByChat: { ...prev.messagesByChat, [chatId]: (prev.messagesByChat[chatId] ?? []).map((m) => (m.id === messageId ? withMine(m, to) : m)) },
        }));
      };
      const mine = message.reactions.find((r) => r.fromMe)?.emoji ?? null;
      const want = mine === emoji ? null : emoji;
      const key = `${accountId} ${messageId}`;
      show(want);
      const busy = reacting.get(key);
      if (busy) return void (busy.want = want);
      const wish = { want, known: mine };
      reacting.set(key, wish);
      try {
        while (wish.want !== wish.known) {
          const next: string | null = wish.want;
          // The one that is there again takes it away
          await transport.toggleReaction({ accountId, chatId, messageId, emoji: next ?? wish.known! });
          wish.known = next;
        }
      } catch {
        show(wish.known);
        get().showNotice('Your reaction wasn’t sent. Check your connection and try again.');
      } finally {
        reacting.delete(key);
      }
    },

    starMessage: orSay(async (chatId, messageId, starred) => {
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
    }),

    votePoll: orSay(async (chatId, messageId, optionId) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.votePoll({
        accountId: activeAccountId,
        chatId,
        messageId,
        optionId,
      });
    }),

    listStickers: async () => {
      const { activeAccountId } = get();
      if (!activeAccountId) return [];
      const transport = ensureTransport();
      // Until 0.1.0-canary.4 the favorites were kept by the page
      for (const url of takeOldFavorites(activeAccountId)) {
        const id = new URLSearchParams(url.split('?')[1]).get('messageId');
        if (id) await transport.setStickerFavorite({ accountId: activeAccountId, id, on: true }).catch(() => {});
      }
      return transport.listStickers({ accountId: activeAccountId });
    },

    getStickerInfo: async (id) => {
      const accountId = get().activeAccountId;
      if (!accountId) throw new Error('No account');
      return ensureTransport().getStickerInfo({ accountId, id });
    },

    setStickerFavorite: async (id, on) => {
      const accountId = get().activeAccountId;
      if (!accountId) return;
      const { onPhone } = await ensureTransport().setStickerFavorite({ accountId, id, on });
      if (!onPhone) get().showNotice(on ? 'Saved here, but your phone couldn’t be told' : 'Removed here, but your phone couldn’t be told');
    },

    setFace: (face) => set({ face }),
    setStickerCard: (stickerCard) => set({ stickerCard }),

    // In the panel on the right: over the chat's details, or alone. Alone it goes with the whole
    // panel and stays in it until that is gone
    setPersonCard: (personCard) =>
      set((s) =>
        personCard ? { personCard, rightDrawer: s.rightDrawer ?? 'person' } : s.rightDrawer === 'person' ? { rightDrawer: null } : { personCard },
      ),

    createGroup: async (group) => {
      const accountId = get().activeAccountId;
      if (!accountId) return null;
      return keepGroup(accountId, await ensureTransport().createGroup({ accountId, group }));
    },
    changeGroup: async (chatId, change) => {
      const accountId = get().activeAccountId;
      if (!accountId) return null;
      return keepGroup(accountId, await ensureTransport().changeGroup({ accountId, chatId, change }));
    },
    groupLink: (chatId, reset) => ensureTransport().groupLink({ accountId: get().activeAccountId ?? '', chatId, reset }),
    setJoining: (joining) => set({ joining }),
    lookAtInvite: (code) => ensureTransport().lookAtInvite({ accountId: get().activeAccountId ?? '', link: `https://chat.whatsapp.com/${code}` }),
    joinGroup: async (code) => {
      const accountId = get().activeAccountId;
      if (!accountId) return null;
      return keepGroup(accountId, await ensureTransport().joinGroup({ accountId, link: `https://chat.whatsapp.com/${code}` }));
    },
    setProfile: async (change) => {
      const accountId = get().activeAccountId;
      if (accountId) await ensureTransport().setProfile({ accountId, change });
    },

    setOpenChannel: (openChannel) => set(openChannel ? { openChannel, rightDrawer: null, personCard: null } : { openChannel }),
    refreshChannels: async () => {
      const accountId = get().activeAccountId;
      if (!accountId) return;
      const channels = await ensureTransport().listChannels({ accountId });
      if (get().activeAccountId === accountId) set({ channels });
    },
    loadPosts: async (channelId, before) => {
      const accountId = get().activeAccountId;
      if (!accountId) return false;
      const got = await ensureTransport().listChannelPosts({ accountId, channelId, before });
      if (get().activeAccountId !== accountId) return false;
      // Kept beside the messages of the chats, so that a voice message is found when it plays
      set((prev) => {
        const all = new Map([...(prev.messagesByChat[channelId] ?? []), ...got].map((p) => [p.id, p as ChannelPost]));
        const posts = [...all.values()].sort((a, b) => a.serverId - b.serverId);
        return { messagesByChat: { ...prev.messagesByChat, [channelId]: posts } };
      });
      return got.length > 0;
    },
    seeChannel: async (channelId) => {
      const accountId = get().activeAccountId;
      const posts = (get().messagesByChat[channelId] ?? []) as ChannelPost[];
      if (accountId) await ensureTransport().seeChannel({ accountId, channelId, serverIds: posts.slice(-30).map((p) => p.serverId) });
    },
    lookAtChannel: async (code) => {
      const accountId = get().activeAccountId;
      if (!accountId) return;
      const lookedChannel = await ensureTransport().lookAtChannel({ accountId, link: `https://whatsapp.com/channel/${code}` });
      if (get().activeAccountId === accountId) set({ lookedChannel, openChannel: lookedChannel.id, rightDrawer: null, personCard: null });
    },
    followChannel: async (channelId, on) => {
      const accountId = get().activeAccountId;
      if (!accountId) return;
      await ensureTransport().followChannel({ accountId, channelId, on });
      // It stays open, with the way back
      const shown = get().channels?.find((c) => c.id === channelId) ?? get().lookedChannel;
      if (shown?.id === channelId) set({ lookedChannel: { ...shown, following: on } });
      await get().refreshChannels();
    },
    reactToPost: async (post, emoji) => {
      const put = (next: ChannelPost) =>
        set((prev) => ({
          messagesByChat: { ...prev.messagesByChat, [post.chatId]: (prev.messagesByChat[post.chatId] ?? []).map((p) => (p.id === post.id ? next : p)) },
        }));
      put(withReaction(post, emoji));
      try {
        await ensureTransport().reactToPost({ accountId: post.accountId, channelId: post.chatId, postId: post.id, serverId: post.serverId, emoji });
      } catch (error) {
        put(post);
        throw error;
      }
    },

    refreshStatuses: async () => {
      const accountId = get().activeAccountId;
      if (!accountId) return;
      const statuses = await ensureTransport().listStatuses({ accountId });
      if (get().activeAccountId === accountId) set({ statuses });
    },
    setWatching: (watching) => set({ watching }),
    setPostingStatus: (postingStatus) => set({ postingStatus }),
    seeStatus: async (id) => {
      const accountId = get().activeAccountId;
      if (accountId) await ensureTransport().seeStatus({ accountId, id });
    },
    postStatus: async (post) => {
      const accountId = get().activeAccountId;
      if (accountId) await ensureTransport().postStatus({ accountId, ...post });
    },
    deleteStatus: async (id) => {
      const accountId = get().activeAccountId;
      if (accountId) await ensureTransport().deleteStatus({ accountId, id });
    },
    answerStatus: async (post, text) => {
      const accountId = get().activeAccountId;
      if (!accountId) return;
      const transport = ensureTransport();
      const chat = await transport.startChat({ accountId, contactId: post.senderId });
      await transport.sendMessage({ accountId, chatId: chat.id, body: text, replyToMessageId: post.id, replyToChatId: STATUS_CHAT, keepDraft: true });
    },

    getPerson: async (id) => {
      const accountId = get().activeAccountId;
      if (!accountId) throw new Error('No account');
      return ensureTransport().getPerson({ accountId, id });
    },

    searchGifs: async (query, cursor) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return { items: [] };
      return ensureTransport().searchGifs({ accountId: activeAccountId, query, cursor });
    },

    hasGifKey: () => ensureTransport().hasGifKey(),
    setGifKey: (key) => ensureTransport().setGifKey({ key }),

    setEditingPhoto: (editingPhoto) => set({ editingPhoto }),
    // What can be opened once isn't here to be passed on
    setForwarding: (messages) => {
      const forwarding = messages?.filter((m) => !m.viewOnce) ?? null;
      set({ forwarding: forwarding?.length ? forwarding : null });
    },

    listRecipients: async () => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return [];
      const transport = ensureTransport();
      const [items, contacts] = await Promise.all([
        get().listEveryChat(),
        transport.listContacts({ accountId }),
      ]);
      const known = new Set(items.flatMap((c) => (c.isGroup ? [c.id] : [c.id, c.title])));
      return [
        ...items
          .filter((c) => !c.isBlocked && !c.hasLeft && !c.adminsOnly)
          .map(({ id, title, avatarUrl, isGroup, isSelfChat, community }) => ({
            id, title, avatarUrl, isGroup, isSelfChat, community: community?.title,
          })),
        ...contacts
          .filter((c) => !known.has(c.id) && !known.has(c.displayName))
          .map((c) => ({ id: c.id, title: c.displayName, avatarUrl: c.avatarUrl, contactId: c.id })),
      ];
    },

    sendToChats: async (to, messages, done = new Map()) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return;
      const transport = ensureTransport();
      let failed: unknown;
      for (const { id, contactId } of to) {
        try {
          const chatId = contactId ? (await transport.startChat({ accountId, contactId })).id : id;
          for (let i = done.get(id) ?? 0; i < messages.length; i += 1) {
            await transport.sendMessage({ ...messages[i]!, accountId, chatId, keepDraft: true });
            done.set(id, i + 1);
          }
          done.set(id, Infinity);
          if (get().messagesByChat[chatId]) void refreshChatMetaAndMedia(transport, accountId, chatId);
        } catch (error) {
          failed ??= error; // the others still get theirs
        }
      }
      if (failed) throw failed;
    },

    forwardMessages: (messages, to, done) =>
      get().sendToChats(
        to,
        messages
          .filter((m) => !m.deleted && m.kind !== 'system')
          .map((m) => ({ ...asOutgoing(m), forwarded: true })),
        done,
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

    togglePin: orSay(async (chatId) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.togglePin({ accountId: activeAccountId, chatId });
    }),

    toggleArchive: orSay(async (chatId) => {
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
            .catch(() => get().showNotice(NOT_DONE));
        },
      );
    }),

    toggleMute: orSay(async (chatId, until) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.toggleMute({ accountId: activeAccountId, chatId, mutedUntil: until });
    }),

    updateChat: async (chatId, change) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return;
      await ensureTransport().updateChat({ accountId, chatId, change });
      if (change.labels || change.isFavorite !== undefined) await get().refreshChatTags();
    },

    clearChat: async (chatId) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return;
      const transport = ensureTransport();
      await transport.clearChat({ accountId, chatId });
      if (get().activeAccountId !== accountId) return;
      set((prev) => ({
        selected: null,
        messagesByChat: prev.messagesByChat[chatId]
          ? { ...prev.messagesByChat, [chatId]: [] }
          : prev.messagesByChat,
      }));
      if (get().composer.targetMessage?.chatId === chatId) get().clearComposerTarget();
      await refreshChatMetaAndMedia(transport, accountId, chatId);
    },

    deleteChat: async (chatId) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return;
      if (get().composer.targetMessage?.chatId === chatId) get().clearComposerTarget();
      await ensureTransport().deleteChat({ accountId, chatId });
      await get().refreshChatTags();
    },

    leaveGroup: async (chatId) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return;
      const transport = ensureTransport();
      await transport.leaveGroup({ accountId, chatId });
      await refreshChatMetaAndMedia(transport, accountId, chatId);
    },

    setMember: async (chatId, memberId, role) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return;
      const details = await ensureTransport().setMember({ accountId, chatId, memberId, role });
      if (get().activeAccountId !== accountId) return;
      set((prev) => ({ chatDetailsById: { ...prev.chatDetailsById, [chatId]: details } }));
    },

    ask: (question) => set({ question }),
    setInfoFor: (infoFor) => set({ infoFor, infoNow: null }),
    setReactedTo: (reactedTo) => set({ reactedTo }),

    refreshChatTags: async () => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return;
      const { items } = await ensureTransport().listChats({ accountId, filter: 'all' });
      if (get().activeAccountId !== accountId) return;
      const labels = [...new Set(items.flatMap((c) => c.labels ?? []))].sort((a, b) => a.localeCompare(b));
      const favorites = items.some((c) => c.isFavorite);
      set({ chatTags: { labels, favorites } });
      // The last one was taken out of the list that is open: there is no way back to it
      const { chatFilter } = get();
      const over =
        chatFilter === 'favorites'
          ? !favorites
          : chatFilter.startsWith('label:') && !labels.includes(chatFilter.slice('label:'.length));
      if (over) await get().setChatFilter('all');
    },

    getPhoneNumber: async (chatId) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return undefined;
      return (await ensureTransport().getChat({ accountId, chatId })).phoneNumber;
    },

    startCall: async (chatId, video) => {
      const { activeAccountId: accountId, call } = get();
      if (!accountId || call) return;
      await ensureTransport()
        .startCall({ accountId, chatId, video })
        .catch(() => get().showNotice('Couldn’t start the call. Try again.'));
    },
    rehearseCall: (video) => {
      const { activeAccountId: accountId } = get();
      const transport = ensureTransport();
      if (!accountId || !transport.rehearseCall) return false;
      transport.rehearseCall({ accountId, video }).catch(() => get().showNotice('There is a call already'));
      return true;
    },
    answerCall: async () => {
      const { call } = get();
      if (!call) return;
      get().pauseVoiceNote();
      await ensureTransport().answerCall({ callId: call.id });
    },
    endCall: async () => {
      const { call } = get();
      if (call) await ensureTransport().endCall({ callId: call.id });
    },
    setCall: async (change) => {
      const { call } = get();
      if (call) await ensureTransport().setCall({ callId: call.id, ...change });
    },

    closeChat: () => {
      flushDraftSave();
      if (get().composer.targetMessage) get().clearComposerTarget();
      set({ activeChatId: null, rightDrawer: null, selected: null, lightboxMediaId: null });
    },

    pinMessage: orSay(async (chatId, messageId, pinned) => {
      const { activeAccountId: accountId } = get();
      if (accountId) await ensureTransport().pinMessage({ accountId, chatId, messageId, pinned });
    }),

    getMessageInfo: async (chatId, messageId) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return null;
      return ensureTransport().getMessageInfo({ accountId, chatId, messageId });
    },

    replyPrivately: async (message) => {
      const { activeAccountId: accountId, chatDetailsById } = get();
      const person = chatDetailsById[message.chatId]?.participants.find((p) => p.id === message.senderId);
      if (!accountId || !person) return;
      const transport = ensureTransport();
      const chat = await transport.startChat({ accountId, contactId: person.id }).catch(() => null);
      if (!chat) {
        get().showNotice(`Couldn’t open a chat with ${person.displayName}. Try again.`);
        return;
      }
      if (get().activeAccountId !== accountId) return;
      set((prev) => ({ chatDetailsById: { ...prev.chatDetailsById, [chat.id]: chat } }));
      await get().selectChat(chat.id);
      if (get().activeChatId === chat.id) {
        get().setComposerMode('reply', { ...message, chatId: chat.id, quoted: message });
      }
    },

    setSelected: (selected) => set({ selected }),
    toggleSelected: (messageId) =>
      set((prev) => {
        const now = prev.selected ?? [];
        return {
          selected: now.includes(messageId) ? now.filter((id) => id !== messageId) : [...now, messageId],
        };
      }),

    markChatRead: async (chatId) => {
      const { activeAccountId } = get();
      if (!activeAccountId) return;
      const transport = ensureTransport();
      await transport.markRead({ accountId: activeAccountId, chatId });
    },

    setComposerMode: (asked, targetMessage = null) => {
      const recording = get().composer.mode === 'voice';
      if (recording && asked === 'edit') return get().showNotice('Send the recording or throw it away first');
      // A recording can be the answer: it goes on
      const mode = recording && asked === 'reply' ? 'voice' : asked;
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

    wordsBack: (chatId, text) => {
      const { activeAccountId, composer, setDraft } = get();
      const editing = activeAccountId && composer.mode === 'edit' && composer.targetMessage?.chatId === chatId;
      const key = editing ? editDraftKey(activeAccountId, chatId) : '';
      const since = (editing ? savedDraftBeforeEdit.get(key) : composer.draftByChat[chatId]) ?? '';
      // Before what was typed since, after what came back a moment ago
      const place = `${activeAccountId} ${chatId}`;
      const before = cameBack.get(place);
      // It never left the box. If something came back already, this is a second one with the same words.
      if (before === undefined && since.trim() === text) return;
      const untouched = before !== undefined && `${since}\n`.startsWith(`${before}\n`);
      const first = untouched ? `${before}\n${text}` : text;
      const rest = untouched ? since.slice(before.length + 1) : since;
      // Written on in the same line: that sentence stays whole
      const goesOn = !untouched && before !== undefined && since.startsWith(before);
      const both = goesOn ? `${since}\n${text}` : rest.trim() ? `${first}\n${rest}` : first;
      cameBack.set(place, goesOn ? both : first);
      if (editing) savedDraftBeforeEdit.set(key, both);
      else setDraft(chatId, both);
    },

    setDraft: (chatId, text) => {
      if (text && get().sounds.sent) readySounds();
      const { activeAccountId, composer } = get();
      const isEditingThisChat =
        composer.mode === 'edit' && composer.targetMessage?.chatId === chatId;
      if (activeAccountId) draftsTaken.add(`${activeAccountId} ${chatId}`);
      if (!text) cameBack.delete(`${activeAccountId} ${chatId}`);
      // Whoever writes has found it
      if (text && get().found) set({ found: null });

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

    moveRow: (rowId, move) => {
      const { activeAccountId, movedRows } = get();
      if (!activeAccountId) return;
      const { [rowId]: _, ...mine } = movedRows[activeAccountId] ?? {};
      const next = { ...movedRows, [activeAccountId]: move ? { ...mine, [rowId]: move } : mine };
      set({ movedRows: next });
      saveMoves(next);
    },

    setCommunityOpen: (communityId, open) => {
      const key = openKey(get().activeAccountId, communityId);
      const rest = get().openCommunities.filter((k) => k !== key);
      const openCommunities = open ? [...rest, key] : rest;
      saveOpenCommunities(openCommunities);
      set({ openCommunities });
    },
    listCommunityChats: async (communityId) => {
      const { activeAccountId: accountId } = get();
      if (!accountId) return [];
      const { items } = await ensureTransport().listChats({ accountId, filter: 'groups' });
      return items.filter((c) => c.community?.id === communityId);
    },

    setListHidden: (listHidden) => set({ listHidden }),
    showNotice: (text, undo, next) => {
      noticeSeq += 1;
      set({ notice: { id: noticeSeq, text, undo, next } });
    },
    hideNotice: () => set({ notice: null }),
    saveFile: async (url, name) => {
      if (get().savingFiles.includes(url)) return;
      set((prev) => ({ savingFiles: [...prev.savingFiles, url] }));
      try {
        const transport = ensureTransport();
        if (transport.keepFile && url.startsWith('/api/file')) {
          tellKept(await transport.keepFile({ url, name }));
        } else {
          await transport.prepareFile({ url });
          saveAs(url, name);
        }
      } catch (err) {
        const why = err instanceof LannerTransportError ? err.message : 'The file couldn’t be fetched. Try again.';
        get().showNotice(why.charAt(0).toUpperCase() + why.slice(1));
      } finally {
        set((prev) => ({ savingFiles: prev.savingFiles.filter((other) => other !== url) }));
      }
    },

    openFile: async (url, name) => {
      if (get().savingFiles.includes(url)) return;
      set((prev) => ({ savingFiles: [...prev.savingFiles, url] }));
      try {
        await ensureTransport().openFile?.({ url, name });
      } catch (err) {
        get().showNotice(err instanceof LannerTransportError ? err.message : 'The file couldn’t be opened. Try again.', undefined, {
          label: 'Save',
          run: () => void get().saveFile(url, name),
        });
      } finally {
        set((prev) => ({ savingFiles: prev.savingFiles.filter((other) => other !== url) }));
      }
    },

    saveText: async (text, name, mimeType) => {
      const { keepFile } = ensureTransport();
      if (!keepFile) {
        downloadText(text, name, mimeType);
        return true;
      }
      const kept = await keepFile({ text, name });
      tellKept(kept);
      return kept !== null;
    },

    setSlowMo: (slowMo) => set({ slowMo }),
    toggleSlowMo: () => set((prev) => ({ slowMo: !prev.slowMo })),
    setRightDrawer: (rightDrawer) => set(rightDrawer && rightDrawer !== 'person' ? { rightDrawer, personCard: null } : { rightDrawer }),
    setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
    setBackupModalOpen: (backupModalOpen) => set({ backupModalOpen }),
    setUpdateModalOpen: (updateModalOpen) => set({ updateModalOpen }),
    setLightboxMediaId: (lightboxMediaId) => set({ lightboxMediaId }),
    setReading: (reading) => set({ reading }),

    playVoiceNote: (messageId) => {
      get().findSpeaker();
      const { voicePlayback, messagesByChat, activeChatId } = get();
      const same = voicePlayback.activeMessageId === messageId;
      const said = same
        ? voicePlayback.note
        : [messagesByChat[activeChatId ?? ''], ...Object.values(messagesByChat)]
            .flatMap((list) => list ?? [])
            .find((m) => m.id === messageId);
      const voiceNote = said && soundIn(said);
      if (!voiceNote) return;
      const note = { ...said, voiceNote };
      if (!note.chatId.endsWith('@newsletter') && !note.fromMe && !note.voiceNote.listened && !get().heardVoice[messageId]) {
        const { accountId, chatId } = note;
        void activeTransport?.markPlayed({ accountId, chatId, messageId }).catch(() => {});
      }
      set((prev) => ({
        heardVoice: { ...prev.heardVoice, [messageId]: true },
        voicePlayback: {
          activeMessageId: messageId,
          note,
          isPlaying: true,
          progress: same ? voicePlace(prev.voicePlayback) : 0,
          // Real sound says itself when it is heard
          since: soundOf(note.voiceNote?.url) ? null : performance.now(),
          speed: voiceSpeedOf(prev, note),
          moved: prev.voicePlayback.moved,
        },
      }));
    },

    pauseVoiceNote: () => {
      if (!get().voicePlayback.isPlaying) return;
      set(({ voicePlayback: v }) => ({
        voicePlayback: { ...v, isPlaying: false, progress: voicePlace(v), since: null },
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
      set(({ voicePlayback: v }) => ({
        voicePlayback: {
          ...v,
          progress: Math.max(0, Math.min(1, progress)),
          moved: v.moved + 1,
          since: v.isPlaying ? performance.now() : null,
        },
      }));
    },

    holdVoiceNote: () => {
      if (get().voicePlayback.since === null) return;
      set(({ voicePlayback: v }) => ({ voicePlayback: { ...v, progress: voicePlace(v), since: null } }));
    },

    voiceLasts: (ms) =>
      set((s) => {
        const { voicePlayback: v } = s;
        if (!v.note?.voiceNote || ms < 1 || v.note.voiceNote.durationMs === ms) return s;
        const place = voicePlace(v);
        return {
          voicePlayback: {
            ...v,
            note: { ...v.note, voiceNote: { ...v.note.voiceNote, durationMs: ms } },
            // Pressed in the middle before anybody knew how long it is: now the sound can go there
            moved: v.note.voiceNote.durationMs < 1 && place > 0 ? v.moved + 1 : v.moved,
            progress: place,
            since: v.since === null ? null : performance.now(),
          },
        };
      }),

    voiceGoesOn: (atMs) =>
      set(({ voicePlayback: v }) => ({
        voicePlayback: {
          ...v,
          progress: (v.note?.voiceNote?.durationMs ?? 0) < 1 ? v.progress : Math.min(1, atMs / v.note!.voiceNote!.durationMs),
          since: v.isPlaying ? performance.now() : null,
        },
      })),

    stopVoiceNote: () => set(({ voicePlayback: v }) => ({ voicePlayback: { ...v, ...NO_VOICE } })),

    finishVoiceNote: () => {
      const { voicePlayback, messagesByChat, heardVoice } = get();
      const { note } = voicePlayback;
      const list = (note && messagesByChat[note.chatId]) ?? [];
      const next = list[list.findIndex((m) => m.id === note?.id) + 1];
      get().stopVoiceNote();
      if (
        note &&
        !note.fromMe &&
        next?.voiceNote &&
        next.senderId === note.senderId &&
        !next.deleted &&
        !next.voiceNote.listened &&
        !heardVoice[next.id]
      ) {
        get().playVoiceNote(next.id);
      }
    },

    setVoiceInView: (messageId) => {
      if (get().voiceInView !== messageId) set({ voiceInView: messageId });
    },

    findSpeaker: () =>
      void activeTransport
        ?.getSpeaker?.()
        .then((speaker) => {
          const now = get().speaker;
          if (now.name !== speaker.name || now.bluetooth !== speaker.bluetooth) set({ speaker });
        })
        .catch(() => {}),

    quietOthers: (on) => void activeTransport?.quietOthers?.({ on }).catch(() => {}),

    setSoundDelay: (ms) => {
      const soundDelays = { ...get().soundDelays, [get().speaker.name]: ms };
      saveSoundDelays(soundDelays);
      set({ soundDelays });
    },

    setSound: (name, on) => {
      const sounds = { ...get().sounds, [name]: on };
      keepSounds(sounds);
      set({ sounds });
      if (on) playSound(name);
    },

    setMicReady: (micReady) => {
      try {
        localStorage.setItem(MIC_READY_KEY, micReady ? '1' : '0');
      } catch {
        // Then only until it is closed
      }
      set({ micReady });
    },

    setVoiceSpeedForAll: (all) => {
      const voiceSpeeds = { ...get().voiceSpeeds, all };
      saveVoiceSpeeds(voiceSpeeds);
      set({ voiceSpeeds });
      get().refreshVoiceSpeed();
    },

    refreshVoiceSpeed: () =>
      set((s) => {
        const { voicePlayback: v } = s;
        const speed = v.note ? voiceSpeedOf(s, v.note) : v.speed;
        if (speed === v.speed) return s;
        // On from where it is, at the new speed
        return {
          voicePlayback: { ...v, speed, progress: voicePlace(v), since: v.isPlaying ? performance.now() : null },
        };
      }),

    cycleVoiceSpeed: (message) => {
      const state = get();
      const current = voiceSpeedOf(state, message);
      const next = VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(current) + 1) % VOICE_SPEEDS.length]!;
      const key = speedKey(state.activeAccountId, message.id);
      const { [key]: _, ...own } = state.voiceSpeeds.own;
      // Back at the usual speed it follows the others again
      const usual = voiceSpeedOf({ ...state, voiceSpeeds: { ...state.voiceSpeeds, own } }, message);
      const voiceSpeeds = { ...state.voiceSpeeds, own: next === usual ? own : { ...own, [key]: next } };
      saveVoiceSpeeds(voiceSpeeds);
      set({ voiceSpeeds });
      get().refreshVoiceSpeed();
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
 * (defaults to `openTransport()`).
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
  draftsTaken.clear();
  useLannerStore.setState(createInitialDataState());
  applyThemeToDocument('obsidian');
}
