# Transport Contract

`frontend/src/transport/` is the **single contract boundary** between React/Zustand and whatever engine powers Lanner (`MockEngine` in Phase 1, Go HTTP+WS in Phase 2, Wails v3 IPC in Phase 3).

> Any change to an RPC signature, payload shape, or event union **must** be updated here, in `frontend/src/transport/types.ts`, and in the Go engine structs (Phase 2+).

---

## 1. Conventions & Parity Rules

1. **JSON-serializable only:** No `Date` objects, `Map`, `Set`, functions, or class instances across the boundary. Use **ISO 8601 UTC strings** for timestamps (`*At`) and integer `durationMs` for media durations.
2. **CamelCase field names:** Go structs carry exact `json:"camelCase"` tags matching TypeScript interfaces 1:1.
3. **Explicit nullability:** Optional fields use `?` in TS and `omitempty` / pointer types in Go. Do not rely on `undefined` vs `null` semantics differing between engines.
4. **Structured errors:** Every rejected RPC throws/returns a `TransportError`:
   ```ts
   type TransportErrorCode =
     | 'NOT_FOUND'
     | 'UNAUTHORIZED'
     | 'DISCONNECTED'
     | 'RATE_LIMITED'
     | 'VALIDATION'
     | 'STORAGE'
     | 'CRYPTO'
     | 'CONFLICT'
     | 'TIMEOUT'
     | 'INTERNAL';

   interface TransportError {
     code: TransportErrorCode;
     message: string;
     retryable: boolean;
     details?: Record<string, unknown>;
   }
   ```
5. **Account scoping:** Account-specific RPCs accept `accountId: AccountId` explicitly (never rely solely on implicit "current account" server state).
6. **Monotonic event sequence:** Every `TransportEvent` carries a monotonic `seq: number` so the frontend can detect gaps after sleep/reconnect and re-sync cleanly.

---

## 2. Core Domain Types

```ts
type AccountId = string;
type ChatId = string;      // e.g. WhatsApp JID string
type MessageId = string;
type Unsubscribe = () => void;

type TextDirection = 'ltr' | 'rtl';
type ChatFilter = 'all' | 'unread' | 'groups' | 'pinned' | 'archived' | 'favorites' | `label:${string}`;
type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
type OutboundPresenceState = 'composing' | 'recording' | 'paused';
type ConnectionState = 'connected' | 'connecting' | 'reconnecting' | 'qr_required' | 'disconnected';
type UpdateChannel = 'stable' | 'canary';

type MessageKind =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'voice'
  | 'document'
  | 'sticker'
  | 'poll'
  | 'location'
  | 'system';

/**
 * `unlinked`: taken off the phone's list. `replaced`: the same link is used elsewhere.
 * `banned`: WhatsApp paused the number. `outdated`: WhatsApp wants a newer version.
 * `storage`: its files can't be opened.
 */
type ConnectionProblem = 'unlinked' | 'replaced' | 'banned' | 'outdated' | 'storage' | (string & {});

/** Linking a phone, one at a time. */
interface LinkState {
  phase: 'idle' | 'starting' | 'waiting' | 'done' | 'expired' | 'failed';
  /** What the square code says. A new one comes about every 20 seconds. */
  qr?: string;
  /** To be typed on the phone, when a number was given. */
  phoneCode?: string;
  /** With `done`: the account that was linked. */
  accountId?: AccountId;
  error?: string;
}

interface AccountSummary {
  id: AccountId;
  label: string;           // Short workspace label (e.g. "Personal", "Work")
  displayName: string;
  phoneNumber: string;
  accentColor: string;     // Per-account dot token (hex)
  avatarColor: string;     // Warm avatar surface tint
  avatarUrl?: string;
  connectionState: ConnectionState;
  unreadTotal: number;
  lastSyncedAt?: string;
  syncProgress?: number;   // 0 to 100 while the phone hands over old chats
  problem?: ConnectionProblem; // Why there is no connection, when waiting doesn't help
  heldBack?: boolean;      // New messages couldn't be stored (full disk): they stay with WhatsApp until there is room
}

interface ChatCommunity {
  id: string;
  title: string;
  avatarUrl?: string;
}

interface ChatSummary {
  id: ChatId;
  accountId: AccountId;
  title: string;
  subtitle?: string;
  isGroup: boolean;
  isSelfChat?: boolean; // its title is your own name with "(You)", its picture yours; both follow your profile
  isOfficial?: boolean; // WhatsApp's own news (0@s.whatsapp.net): by the address, never by a name. Nobody can answer
  isNew?: boolean; // nothing was ever written: not in listChats, and chat.updated doesn't add it
  avatarColor: string;
  avatarUrl?: string;
  unreadCount: number;
  isPinned: boolean;
  isArchived: boolean;
  isMuted: boolean;
  mutedUntil?: string | null; // ISO timestamp or null if unmuted
  lastMessage?: MessageRecord;
  /** Newer than the last message, and to something you wrote or your own. */
  lastReaction?: { emoji: string; senderName: string; fromMe: boolean; message: MessageRecord };
  lastActivityAt: string;
  draftText?: string;
  presence?: 'online' | 'typing' | 'recording' | 'offline';
  lastSeenAt?: string;
  /** Marked by hand to be read later; there is no count. */
  markedUnread?: boolean;
  isFavorite?: boolean;
  /** Only people can be blocked. */
  isBlocked?: boolean;
  /** You are no longer in this group; what was written stays. */
  hasLeft?: boolean;
  /** The community this group belongs to. */
  community?: ChatCommunity;
  /** Announcements: only admins write there, and you are not one. */
  adminsOnly?: boolean;
  /** Kept on this computer only, never sent to WhatsApp. A label is there as long as a chat has it. */
  labels?: string[];
  /** Voice messages in this chat start at this speed; none: the usual one. */
  voiceSpeed?: number;
}

interface Contact {
  /** Also the id of the chat with them, once there is one. */
  id: string;
  displayName: string;
  phoneNumber: string;
  /** What they wrote about themselves. */
  about?: string;
  avatarColor: string;
  avatarUrl?: string;
}

/** Somebody looked at: from a mention, or from a name in a group. */
export interface Person extends Contact {
  username?: string;
  /** This account itself. */
  isMe?: boolean;
  /** Groups both are in. */
  groups: Array<{ id: ChatId; title: string; avatarUrl?: string }>;
}

interface ChatParticipant {
  id: string;
  displayName: string;
  phoneNumber?: string;
  avatarColor: string;
  avatarUrl?: string;
  role?: 'admin' | 'member';
}

interface ChatDetails extends ChatSummary {
  description?: string;
  phoneNumber?: string;
  participants: ChatParticipant[];
  starredCount: number;
  mediaCount: number;
  createdAt?: string;
}

interface Reaction {
  emoji: string;
  senderId: string;
  senderName?: string;
  fromMe: boolean;
  updatedAt: string;
}

interface PollOption {
  id: string;
  label: string;
  voterIds: string[];
  votedByMe: boolean;
}

interface PollData {
  question: string;
  multiSelect: boolean;
  options: PollOption[];
  totalVotes: number;
}

interface VoiceNote {
  mediaId: string;
  url: string;
  mimeType: string;
  durationMs: number;
  waveform: number[];      // Normalized 0..1 amplitude samples
  /** Heard: by me, or for one I sent by everybody it went to. */
  listened?: boolean;
}

interface MediaAttachment {
  mediaId: string;
  kind: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  mimeType: string;
  fileName?: string;
  caption?: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
  /** A document's pages. Its `thumbUrl` is a picture of the first one, `width` and `height` that picture's size. */
  pageCount?: number;
  /** A tiny blurred one, there before the file is. */
  previewUrl?: string;
  thumbUrl?: string;
  fullUrl?: string;
  /** A video that plays by itself, silent and in a loop. */
  gif?: boolean;
  /** A video note: it is shown in a circle. */
  round?: boolean;
  /** A sticker's sound. It is silent until the sticker is pressed. */
  soundUrl?: string;
}

/** What can be set on a chat with `updateChat`. */
interface ChatChange {
  markedUnread?: boolean;
  isFavorite?: boolean;
  isBlocked?: boolean;
  labels?: string[];
  voiceSpeed?: number | null;
}

/** Who has got a message, and when. */
interface MessageInfo {
  sentAt: string;
  deliveredAt?: string;
  readAt?: string;
  /** A voice message was listened to. */
  playedAt?: string;
  /** In a group: one line for each person. */
  people?: Array<{ id: string; name: string; deliveredAt?: string; readAt?: string }>;
}

interface Call {
  id: string;
  accountId: AccountId;
  chatId: ChatId;
  title: string;
  avatarUrl?: string;
  incoming: boolean;
  video: boolean;
  /** `calling` until their phone rings. */
  state: 'calling' | 'ringing' | 'active' | 'ended';
  answeredAt?: string;
  endReason?: 'hungUp' | 'declined' | 'noAnswer' | 'missed';
  muted: boolean;
  camera: boolean;
  /** Only played through: no sound, no picture, nobody is called. */
  demo?: boolean;
}

/** What an address in a message is about. For a message that came in, its sender's app made it. */
interface LinkPreview {
  url: string;
  title?: string;
  description?: string;
  thumbUrl?: string; // a data address
  fullUrl?: string; // a larger one, from WhatsApp and not from the site
  width?: number;
  height?: number;
  video?: boolean;
}

interface MessageRecord {
  id: MessageId;
  chatId: ChatId;
  accountId: AccountId;
  senderId: string;
  senderName?: string;
  senderColor?: string;
  fromMe: boolean;
  kind: MessageKind;
  body: string;            // Message text or media caption
  dir: TextDirection;      // Precomputed per-message bidi direction
  status: MessageStatus;
  replyToMessageId?: MessageId;
  reactions: Reaction[];
  media?: MediaAttachment;
  voiceNote?: VoiceNote;
  poll?: PollData;
  isStarred: boolean;
  /** Who the text mentions. The engine writes them the way WhatsApp does. */
  mentions?: Mention[];
  forwarded?: boolean;
  /** For everyone in the chat. */
  isPinned?: boolean;
  /** The answered message, when it is from another chat (a private reply). */
  quoted?: MessageRecord;
  link?: LinkPreview;
  /** Can be opened only once, on a phone: WhatsApp doesn't give it to computers. `message`: it doesn't say what it is. An own one loses its file when it is sent. */
  viewOnce?: 'photo' | 'video' | 'voice' | 'message';
  editedAt?: string;
  deleted?: boolean;
  deletedScope?: 'me' | 'everyone';
  createdAt: string;
}

/** A sticker or a GIF that can be sent. */
interface ClipChoice {
  id: string;
  /** What is on it, for search and for screen readers. */
  label: string;
  url: string;
  /** A small version for the list of choices. */
  previewUrl?: string;
  thumbUrl?: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  durationMs?: number;
  /** A sticker's sound. It is silent until the sticker is pressed. */
  soundUrl?: string;
  /** One of the favorites, those of the phone included. */
  favorite?: boolean;
  /** When this account sent it last. */
  usedAt?: string;
}

/** What a sticker's file says about it. */
export interface StickerInfo {
  name?: string;
  owner?: string;
  favorite: boolean;
}

/** A sticker that is looked at: from a message (its id) or from the list. */
export interface StickerShown {
  id: string;
  url: string;
  label: string;
  sentBy?: string;
}

/** One page of GIFs. */
interface GifPage {
  items: ClipChoice[];
  nextCursor?: string;
  /** No GIPHY key is saved, so these are not from a real search. */
  needsKey?: boolean;
}

interface Mention {
  /** A participant, or `all` for everyone in the group. */
  id: string;
  /** As it stands in the text, after the `@`. */
  name: string;
}

interface SendMessageInput {
  accountId: AccountId;
  chatId: ChatId;
  /** The id it gets, if it looks like one of WhatsApp's (3EB0 and 18 hex digits): so it can be shown before the answer. */
  clientTempId?: string;
  kind?: 'text' | 'image' | 'video' | 'sticker' | 'audio' | 'document' | 'voice' | 'poll';
  body: string;
  replyToMessageId?: MessageId;
  /** The chat that message is in, when it is another one. */
  replyToChatId?: ChatId;
  media?: Omit<MediaAttachment, 'mediaId'> & { mediaId?: string };
  voiceNote?: Omit<VoiceNote, 'mediaId'> & { mediaId?: string };
  poll?: {
    question: string;
    options: string[];
    multiSelect: boolean;
  };
  /** It was somebody's message before; shown on it as "Forwarded". */
  /** Who the text mentions. The engine writes them the way WhatsApp does. */
  mentions?: Mention[];
  forwarded?: boolean;
  /** Only for photos, videos and voice messages; anything else is refused. */
  viewOnce?: boolean;
  /** Sent from outside the chat: what is typed there stays. */
  keepDraft?: boolean;
  linkUrl?: string; // the address in the text that gets a preview; the message waits at most 4 seconds for it
  link?: LinkPreview; // one that is there already, of a forwarded message: its site isn't asked again
}

interface SearchHit {
  messageId: MessageId;
  chatId: ChatId;
  chatTitle: string;
  senderName?: string;
  fromMe?: boolean;
  kind: MessageKind;
  snippet: string;         // Contextual excerpt around match
  dir: TextDirection;
  createdAt: string;
}

interface MediaItem {
  mediaId: string;
  messageId: MessageId;
  chatId: ChatId;
  category: 'media' | 'documents' | 'links';
  kind: 'image' | 'video' | 'document' | 'audio' | 'link';
  mimeType?: string;
  fileName?: string;
  url?: string;
  thumbUrl?: string;
  caption?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationMs?: number;
  senderName?: string;
  createdAt: string;
}

interface BackupInfo {
  id: string;
  accountId: AccountId;
  accountName: string;
  filePath: string;
  sizeBytes: number;
  messageCount: number;
  mediaCount: number;
  chatCount: number;
  encrypted: boolean;
  includesMedia: boolean;
  sha256: string;
  createdAt: string;
}

type BackupPhase = 'idle' | 'snapshotting' | 'encrypting' | 'verifying' | 'done' | 'error';

interface BackupProgressState {
  accountId: AccountId;
  jobId: string;
  phase: BackupPhase;
  progress: number;        // 0..100
  error?: string;
}

interface ExportResult {
  outputPath: string;
  fileName: string;
  format: 'json' | 'html';
  messageCount: number;
  sizeBytes: number;
  exportContent: string;   // Standalone portable JSON or HTML payload
  createdAt: string;
}

interface UpdatePlatformAsset {
  file: string;
  os: 'windows' | 'macos' | 'linux';
  arch: 'amd64' | 'arm64';
  kind: 'nsis' | 'dmg' | 'tar.gz' | 'appimage' | 'deb';
  sizeBytes: number;
  sha256: string;
}

interface UpdateInfo {
  version: string;
  channel: UpdateChannel;
  tag: string;
  publishedAt: string;
  minUpdaterVersion: string;
  notesMarkdown: string;
  assetFile: string;
  assetSizeBytes: number;
  assetSha256: string;
  signatureKeyId: string;
  signatureAlgorithm: 'Ed25519';
  signatureVerified: boolean;
  assets: UpdatePlatformAsset[];
}

type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'restarting'
  | 'up-to-date'
  | 'error';

interface UpdateState {
  currentVersion: string;
  channel: UpdateChannel;
  phase: UpdatePhase;
  availableUpdate: UpdateInfo | null;
  progress: number;        // 0..100
  bytesDownloaded: number;
  totalBytes: number;
  lastCheckedAt?: string;
  error?: string;
}

interface BootstrapSnapshot {
  accounts: AccountSummary[];
  activeAccountId: AccountId | null;
  appVersion: string;
  channel: UpdateChannel;
  lastSeq: number;
}
```

---

## 3. `Transport` RPC Interface

```ts
export interface Transport {
  // Lifecycle & Event Subscription
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  subscribe(listener: (event: TransportEvent) => void): Unsubscribe;
  getBootstrapSnapshot(): Promise<BootstrapSnapshot>;
  destroy(): void;

  // Accounts
  listAccounts(): Promise<AccountSummary[]>;
  /** True when everything in it is made up. */
  readonly demo?: boolean;
  /**
   * Starts linking a phone and emits `link.changed` for every step. With `accountId` that
   * account is linked again, and only its own number will do. With `phoneNumber` there is
   * also a code to type on the phone.
   */
  startLink(input: { accountId?: AccountId; phoneNumber?: string }): Promise<LinkState>;
  cancelLink(): Promise<void>;
  /** Off the phone's list of linked devices, and everything of it off this computer. Emits `account.removed`. */
  unlinkAccount(input: { accountId: AccountId }): Promise<void>;
  /** Tries the connection again now. */
  reconnectAccount(input: { accountId: AccountId }): Promise<void>;
  /** Quiet: others don't see that you read. */
  getQuiet(): Promise<boolean>;
  setQuiet(input: { on: boolean }): Promise<void>;
  /** Hidden: others don't see you online or typing. WhatsApp then doesn't tell you about them either. */
  getHidden(): Promise<boolean>;
  setHidden(input: { on: boolean }): Promise<void>;
  /** Whether somebody is in front of the window: only then does the account show as online. */
  setLooking(input: { on: boolean }): Promise<void>;
  /** What the installed app does by itself; null in a browser, where it can't. */
  getDesktopSettings(): Promise<DesktopSettings | null>;
  /** `{ name, bluetooth }` of where the computer plays sound now. Only in the installed app. */
  getSpeaker?(): Promise<Speaker>;
  /** A voice message plays: said again every two seconds, or it counts as over after six. Only in the installed app. */
  quietOthers?(input: { on: boolean }): Promise<void>;
  setDesktopSettings(change: Partial<DesktopSettings>): Promise<void>;
  /** Shows a made-up notification in the chosen style. */
  previewNotification(): Promise<void>;

  /**
   * Favorites first, then the ones sent lately, then those that came in chats; each once. A picture may have to come from
   * the phone first: its address answers 503 then, and is asked again later (`askForSticker` in `transport/stickerFile.ts`).
   */
  listStickers(input: { accountId: AccountId }): Promise<ClipChoice[]>;
  /** `id`: a sticker's, or that of a message with one. */
  getStickerInfo(input: { accountId: AccountId; id: string }): Promise<StickerInfo>;
  /** Kept on this computer; the phone isn't told. */
  /** Here and on the phone. It counts here also when the phone can't be told: then `onPhone` is false. */
  setStickerFavorite(input: { accountId: AccountId; id: string; on: boolean }): Promise<{ onPhone: boolean }>;

  /** GIFs to send; no `query` gives the popular ones. `UNAUTHORIZED`: the key was not accepted. */
  searchGifs(input: { accountId: AccountId; query?: string; cursor?: string }): Promise<GifPage>;
  /** Whether a GIPHY key is saved. The key itself never comes back out. */
  hasGifKey(): Promise<boolean>;
  /** Saves the person's own GIPHY key on this computer; `null` removes it. */
  setGifKey(input: { key: string | null }): Promise<void>;

  // Groups and the own profile. An error's message is a sentence for the person.
  createGroup(input: { accountId: AccountId; group: GroupChange }): Promise<GroupResult>;
  changeGroup(input: { accountId: AccountId; chatId: ChatId; change: GroupChange }): Promise<GroupResult>;
  /** The invite link; `reset` makes the old one worthless. Only for admins. */
  groupLink(input: { accountId: AccountId; chatId: ChatId; reset?: boolean }): Promise<string>;
  /** Looks where a link leads. Nobody there notices. */
  lookAtInvite(input: { accountId: AccountId; link: string }): Promise<GroupInvite>;
  joinGroup(input: { accountId: AccountId; link: string }): Promise<GroupResult>;
  /** Name, About and picture are saved one after another. An error names the part that failed and what is saved already. */
  setProfile(input: { accountId: AccountId; change: ProfileChange }): Promise<void>;

  // Channels
  /** The followed ones, the newest post first. */
  listChannels(input: { accountId: AccountId }): Promise<Channel[]>;
  /** Up to 30 posts before one, or the newest ones; the oldest first. */
  listChannelPosts(input: { accountId: AccountId; channelId: string; before?: number }): Promise<ChannelPost[]>;
  /** Everything up to now was read. Unless reading is kept quiet, the posts count these views. */
  seeChannel(input: { accountId: AccountId; channelId: string; serverIds: number[] }): Promise<void>;
  lookAtChannel(input: { accountId: AccountId; link: string }): Promise<Channel>;
  followChannel(input: { accountId: AccountId; channelId: string; on: boolean }): Promise<void>;
  /** An empty `emoji` takes it back. */
  reactToPost(input: { accountId: AccountId; channelId: string; postId: string; serverId: number; emoji: string }): Promise<void>;

  // Status
  /** Who posted something in the last 24 hours: the own posts first, then the newest. */
  listStatuses(input: { accountId: AccountId }): Promise<StatusPerson[]>;
  /** Only for what was really on the screen. Unless reading is kept quiet, its owner is told. */
  seeStatus(input: { accountId: AccountId; id: string }): Promise<void>;
  /**
   * Shows words on a colour, or a photo or video, to those the phone's status privacy names.
   * Fails with `VALIDATION`, and a sentence for the person, when it can't be sure who that is.
   */
  postStatus(input: { accountId: AccountId; body: string; background?: string; media?: MediaAttachment }): Promise<void>;
  /** Takes an own one back, for everybody. */
  deleteStatus(input: { accountId: AccountId; id: string }): Promise<void>;

  // Chats
  listChats(input: {
    accountId: AccountId;
    filter?: ChatFilter;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: ChatSummary[]; nextCursor?: string }>;
  getChat(input: { accountId: AccountId; chatId: ChatId }): Promise<ChatDetails>;
  /** Everybody this account can write to, by name. */
  listContacts(input: { accountId: AccountId }): Promise<Contact[]>;
  /** What is known about one person; `about` is asked from WhatsApp when there is a connection. */
  getPerson(input: { accountId: AccountId; id: string }): Promise<Person>;
  /**
   * The chat with one person: the one that is there already, or a new empty one.
   * An empty chat is not in `listChats` until something is written in it.
   * Fails with `NOT_FOUND` when the number is not on WhatsApp.
   */
  startChat(input: {
    accountId: AccountId;
    contactId?: string;
    phoneNumber?: string;
  }): Promise<ChatDetails>;
  updateChat(input: { accountId: AccountId; chatId: ChatId; change: ChatChange }): Promise<ChatSummary>;
  /** Takes all messages away, for you only. The chat stays. */
  clearChat(input: { accountId: AccountId; chatId: ChatId }): Promise<void>;
  /** Takes the chat away, for you only. Emits `chat.removed`. */
  deleteChat(input: { accountId: AccountId; chatId: ChatId }): Promise<void>;
  leaveGroup(input: { accountId: AccountId; chatId: ChatId }): Promise<void>;
  /** `role: null` takes the person out of the group. Only for admins. */
  setMember(input: {
    accountId: AccountId;
    chatId: ChatId;
    memberId: string;
    role: 'admin' | 'member' | null;
  }): Promise<ChatDetails>;
  /** One pinned message a chat, for everyone in it; a new one takes its place. */
  // Pinned here it stays for 7 days; pinned on a phone, as long as was chosen there. Then `message.updated` says it is over.
  pinMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    pinned: boolean;
  }): Promise<MessageRecord>;
  getMessageInfo(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
  }): Promise<MessageInfo>;
  /** Resolves once the file behind an address of a message can be saved; fails with a sentence when it can't. */
  prepareFile(input: { url: string }): Promise<void>;
  /**
   * The installed app opens a message's file in the program Windows has for it, and saves
   * with a window that asks where. Missing in a browser, which downloads by itself.
   * `keepFile` gives null when the person changed their mind.
   */
  openFile?(input: { url: string; name: string }): Promise<void>;
  keepFile?(input: { url: string; name: string } | { text: string; name: string }): Promise<{ id: string; name: string } | null>;
  /** Shows a file that was just saved in its folder. */
  showKept?(input: { id: string }): Promise<void>;
  /** One call at a time, in all accounts together. All of these emit `call.changed`. */
  startCall(input: { accountId: AccountId; chatId: ChatId; video: boolean }): Promise<Call>;
  answerCall(input: { callId: string }): Promise<void>;
  /** Hangs up, or declines one that rings. */
  endCall(input: { callId: string }): Promise<void>;
  setCall(input: { callId: string; muted?: boolean; camera?: boolean }): Promise<void>;
  /** Only in the demo, to see what being called looks like. */
  rehearseCall?(input: { accountId: AccountId; video: boolean }): Promise<Call>;
  togglePin(input: {
    accountId: AccountId;
    chatId: ChatId;
    pinned?: boolean;
  }): Promise<ChatSummary>;
  toggleArchive(input: {
    accountId: AccountId;
    chatId: ChatId;
    archived?: boolean;
  }): Promise<ChatSummary>;
  toggleMute(input: {
    accountId: AccountId;
    chatId: ChatId;
    muted?: boolean;
    mutedUntil?: string | null;
  }): Promise<ChatSummary>;
  markRead(input: {
    accountId: AccountId;
    chatId: ChatId;
    upToMessageId?: MessageId;
  }): Promise<void>;
  /** Somebody's voice message was heard here. They are told unless "Read quietly" is on. */
  markPlayed(input: { accountId: AccountId; chatId: ChatId; messageId: MessageId }): Promise<void>;
  saveDraft(input: { accountId: AccountId; chatId: ChatId; text: string }): Promise<void>;
  sendPresence(input: {
    accountId: AccountId;
    chatId: ChatId;
    state: OutboundPresenceState;
  }): Promise<void>;

  // Messages
  listMessages(input: {
    accountId: AccountId;
    chatId: ChatId;
    beforeCursor?: string;
    afterCursor?: string;
    limit?: number;
  }): Promise<{ items: MessageRecord[]; prevCursor?: string; nextCursor?: string }>;
  /** Resolves when it is on its way, not when it arrived: `message.status` and `message.updated` tell that. */
  /** What an address is about; null when it has nothing to show. `GET /api/preview?url=` */
  linkPreview(input: { url: string }): Promise<LinkPreview | null>;
  sendMessage(input: SendMessageInput): Promise<MessageRecord>;
  /** Tries one again whose status is `failed`. */
  resendMessage(input: { accountId: AccountId; chatId: ChatId; messageId: MessageId }): Promise<MessageRecord>;
  editMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    text: string;
    mentions?: Mention[];
  }): Promise<MessageRecord>;
  /**
   * Its file goes from the disk too, unless another message, a status or a channel post has the same one.
   * The same holds for `clearChat`, `deleteChat` and what is deleted on the phone or by the sender.
   */
  deleteMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    scope?: 'me' | 'everyone';
  }): Promise<MessageRecord>;
  toggleReaction(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    emoji: string;
  }): Promise<MessageRecord>;
  starMessage(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    starred: boolean;
  }): Promise<MessageRecord>;
  votePoll(input: {
    accountId: AccountId;
    chatId: ChatId;
    messageId: MessageId;
    optionId: string;
  }): Promise<MessageRecord>;

  // Search (FTS5 on Go backend)
  /** Everywhere: best match first. With a `chatId`: the newest first, so a limit never drops them. */
  searchMessages(input: {
    accountId: AccountId;
    query: string;
    chatId?: ChatId;
    kind?: MessageKind;
    limit?: number;
  }): Promise<{ items: SearchHit[]; tookMs: number }>;

  // Media & Attachments
  /**
   * What was shared in a chat, oldest first. Stickers aren't part of it. The engine gives every
   * item a `thumbUrl` (`/api/thumb`), which never waits for WhatsApp; `url` may have to.
   */
  listMedia(input: {
    accountId: AccountId;
    chatId: ChatId;
    category?: 'media' | 'documents' | 'links';
  }): Promise<{ items: MediaItem[] }>;

  // Local Backups & Portable Exports
  listBackups(input?: { accountId?: AccountId }): Promise<BackupInfo[]>;
  createBackup(input: {
    accountId: AccountId;
    encrypted?: boolean;
    includesMedia?: boolean;
    passphrase?: string;
  }): Promise<BackupInfo>;
  exportChat(input: {
    accountId: AccountId;
    chatId: ChatId;
    format: 'json' | 'html';
    includeMedia?: boolean;
  }): Promise<ExportResult>;

  // Updater (Phase 3 desktop shell; simulated in Phase 1)
  getUpdateState(): Promise<UpdateState>;
  checkForUpdates(input?: { includeCanary?: boolean }): Promise<UpdateInfo | null>;
  downloadUpdate(input?: { version?: string }): Promise<UpdateState>;
  applyUpdate(): Promise<UpdateState>;
}
```

---

## 4. Real-Time `TransportEvent` Union

Every event includes `seq: number` and `emittedAt: string` (ISO 8601 UTC).

```ts
/** Choices about the program, kept beside it and not with an account. */
export interface DesktopSettings {
  /** Closing the window leaves Lanner running beside the clock. */
  keepRunning: boolean;
  notify: boolean;
  /** Notifications show what was written; without it only who wrote. */
  notifyText: boolean;
  /** A short sound with Lanner's own card or pill. Windows' notifications have theirs. */
  notifySound: boolean;
  /** Other programs are turned down while a voice message plays. */
  quietOthers: boolean;
  /** Lanner's own card or pill, or what Windows shows. */
  notifyStyle: 'card' | 'pill' | 'windows';
  /** Empty: where the style usually is. */
  notifyPlace: '' | 'bottom-right' | 'top-right' | 'top' | 'bottom-left';
  /** On every screen, or only on the main one. */
  notifyScreens: 'all' | 'main';
  /** How many screens there are now. */
  screens: number;
  /** 0: until it is closed. */
  notifySeconds: number;
  /** Only in Lanner Canary: it notifies also for accounts that Lanner, running beside it, already notifies for. */
  alongside?: boolean;
}

export type TransportEvent =
  | {
      seq: number;
      emittedAt: string;
      type: 'account.connection';
      accountId: AccountId;
      state: ConnectionState;
      reason?: string;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'account.updated';
      account: AccountSummary;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'account.removed';
      accountId: AccountId;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'link.changed';
      link: LinkState;
    }
  /** So much is new, or was missed, that the chats have to be read again. No account: all of them. */
  | {
      seq: number;
      emittedAt: string;
      type: 'chats.changed';
      accountId?: AccountId;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'call.changed';
      call: Call;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'chat.removed';
      accountId: AccountId;
      chatId: ChatId;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'chat.updated';
      accountId: AccountId;
      chat: ChatSummary;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'typing.changed';
      accountId: AccountId;
      chatId: ChatId;
      participantId?: string;
      participantName?: string;
      state: 'online' | 'typing' | 'recording' | 'offline';
      lastSeenAt?: string;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'message.created';
      accountId: AccountId;
      chatId: ChatId;
      clientTempId?: string;
      message: MessageRecord;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'message.updated';
      accountId: AccountId;
      chatId: ChatId;
      message: MessageRecord;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'message.deleted';
      accountId: AccountId;
      chatId: ChatId;
      messageId: MessageId;
      scope: 'me' | 'everyone';
      message: MessageRecord;
    }
  | {
      seq: number;
      emittedAt: string;
      /** How much of its file has gone to WhatsApp or come from it, in percent. 99 at most on the way out: that it is whole, the status says. */
      type: 'message.progress';
      accountId: AccountId;
      chatId: ChatId;
      messageId: MessageId;
      progress: number;
      /** It comes from WhatsApp: 0 when it begins, 100 when it is here, `error` when it didn't come. */
      incoming?: boolean;
      error?: string;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'message.status';
      accountId: AccountId;
      chatId: ChatId;
      messageId: MessageId;
      status: MessageStatus;
    }
  | {
      seq: number;
      emittedAt: string;
      /** Somebody got, read or played it. In a group the status alone doesn't say who. */
      type: 'message.info';
      accountId: AccountId;
      chatId: ChatId;
      messageId: MessageId;
      info: MessageInfo;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'backup.progress';
      accountId: AccountId;
      jobId: string;
      phase: 'snapshotting' | 'encrypting' | 'verifying' | 'done' | 'error';
      progress: number;      // 0..100
      error?: string;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'backup.completed';
      accountId: AccountId;
      jobId: string;
      backup: BackupInfo;
    }
  | {
      seq: number;
      emittedAt: string;
      /** A notification was pressed. */
      type: 'chat.open';
      accountId: AccountId;
      chatId: ChatId;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'update.available';
      update: UpdateInfo;
    }
  | {
      seq: number;
      emittedAt: string;
      type: 'update.progress';
      version: string;
      phase: 'downloading' | 'verifying' | 'ready' | 'restarting' | 'up-to-date' | 'error';
      progress: number;      // 0..100
      bytesDownloaded: number;
      totalBytes: number;
      error?: string;
    };
```

---

## 5. TypeScript ↔ Go Parity Verification

Once `backend/` is initialized in Phase 2:
- Define canonical Go request/response structs in `backend/internal/transport/types.go` with matching JSON tags.
- Add golden JSON fixture tests shared between `frontend/src/transport/` and `backend/internal/transport/` to catch field renames or nullability drift in CI.
- Any breaking change increments a contract version field and updates both sides in a single PR.
