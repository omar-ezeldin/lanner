import { detectTextDirection } from '@/lib/bidi';
import { madeUpPreview } from './madeUpPreview';
import type {
  ChatCommunity,
  ClipChoice,
  AccountId,
  AccountSummary,
  BackupInfo,
  ChatDetails,
  Contact,
  ChatId,
  ChatParticipant,
  MediaAttachment,
  MessageKind,
  MessageRecord,
  MessageStatus,
  PollData,
  Reaction,
  Channel,
  ChannelPost,
  StatusPerson,
  StatusPost,
  UpdateInfo,
  VoiceNote,
} from './types';

export interface AccountFixtureStore {
  account: AccountSummary;
  chats: Record<ChatId, ChatDetails>;
  messagesByChat: Record<ChatId, MessageRecord[]>;
  backups: BackupInfo[];
  contacts: Contact[];
  statuses: StatusPerson[];
  channels: Array<Channel & { posts: ChannelPost[] }>;
}

export interface InitialFixtureState {
  appVersion: string;
  channel: 'stable' | 'canary';
  accountsById: Record<AccountId, AccountFixtureStore>;
  accountOrder: AccountId[];
  availableUpdate: UpdateInfo;
}

/** Tests stand still; the running demo is always "just now". */
const BASE_EPOCH =
  import.meta.env.MODE === 'test'
    ? Date.parse('2026-12-20T15:30:00Z')
    : Date.now();

function isoMinutesAgo(minutesAgo: number): string {
  return new Date(BASE_EPOCH - minutesAgo * 60_000).toISOString();
}

function makeWaveform(seed: number, length = 32): number[] {
  const bars: number[] = [];
  for (let i = 0; i < length; i++) {
    const wave =
      0.45 +
      0.32 * Math.sin((i + seed) * 0.55) +
      0.18 * Math.cos((i * 1.7 + seed * 2.1) * 0.65);
    const envelope = Math.sin(((i + 1) / (length + 1)) * Math.PI);
    const value = Math.max(0.14, Math.min(0.98, wave * (0.45 + 0.55 * envelope)));
    bars.push(Number(value.toFixed(2)));
  }
  return bars;
}

interface MessageSeed {
  id: string;
  senderId: string;
  senderName?: string;
  senderColor?: string;
  fromMe: boolean;
  kind?: MessageKind;
  body: string;
  status?: MessageStatus;
  replyToMessageId?: string;
  reactions?: Reaction[];
  media?: MediaAttachment;
  voiceNote?: VoiceNote;
  poll?: PollData;
  link?: MessageRecord['link'];
  isStarred?: boolean;
  editedAt?: string;
  deleted?: boolean;
  deletedScope?: 'me' | 'everyone';
  minutesAgo: number;
}

/** A big group to look at long lists with. All of these names are made up. */
const CLASSMATES: ChatParticipant[] = ['Mansour', 'Fouad', 'El Naggar', 'Zaki', 'Shawky'].flatMap((last, i) =>
  ['Hana', 'Yara', 'Seif', 'Malak', 'Adham', 'Jana', 'Marwan', 'Farida', 'Hazem'].map((first, k) => ({
    id: `user-class-${i * 9 + k}`,
    displayName: `${first} ${last}`,
    phoneNumber: `+20 100 000 0${200 + i * 9 + k}`,
    avatarColor: '#64748B',
    role: 'member' as const,
  })),
);

function classReactions(): Reaction[] {
  const emojis = ['👍', '👍', '❤️', '👍', '😭', '🙏', '👍', '😂', '👍', '😭', '🔥', '👍', '😮'];
  return CLASSMATES.map((p, i) => ({
    emoji: emojis[i % emojis.length]!,
    senderId: p.id,
    senderName: p.displayName,
    fromMe: false,
    updatedAt: isoMinutesAgo(1900 - i * 7),
  }));
}

function buildMessages(
  accountId: AccountId,
  chatId: ChatId,
  seeds: MessageSeed[],
): MessageRecord[] {
  return seeds
    .slice()
    .sort((a, b) => b.minutesAgo - a.minutesAgo)
    .map((seed) => {
      const createdAt = isoMinutesAgo(seed.minutesAgo);
      const directionSource =
        seed.body || seed.poll?.question || seed.media?.caption || '';
      return {
        id: seed.id,
        chatId,
        accountId,
        senderId: seed.senderId,
        senderName: seed.senderName,
        senderColor: seed.senderColor,
        fromMe: seed.fromMe,
        kind: seed.kind ?? 'text',
        body: seed.deleted ? '' : seed.body,
        dir: detectTextDirection(directionSource),
        status: seed.status ?? (seed.fromMe ? 'read' : 'delivered'),
        replyToMessageId: seed.replyToMessageId,
        link: seed.link,
        reactions: seed.reactions ?? [],
        media: seed.deleted ? undefined : seed.media,
        voiceNote: seed.deleted ? undefined : seed.voiceNote,
        poll: seed.deleted ? undefined : seed.poll,
        isStarred: seed.isStarred ?? false,
        editedAt: seed.editedAt,
        deleted: seed.deleted,
        deletedScope: seed.deletedScope,
        createdAt,
      };
    });
}

function createChatDetails(params: {
  id: ChatId;
  accountId: AccountId;
  title: string;
  subtitle?: string;
  description?: string;
  phoneNumber?: string;
  isGroup: boolean;
  isSelfChat?: boolean;
  avatarColor: string;
  avatarUrl?: string;
  unreadCount: number;
  isPinned: boolean;
  isArchived?: boolean;
  mutedUntil?: string | null;
  presence?: 'online' | 'typing' | 'recording' | 'offline';
  lastSeenAt?: string;
  participants: ChatParticipant[];
  messages: MessageRecord[];
  createdAt: string;
  community?: ChatCommunity;
  adminsOnly?: boolean;
}): ChatDetails {
  const lastMessage = params.messages[params.messages.length - 1];
  const starredCount = params.messages.filter((m) => m.isStarred && !m.deleted).length;
  const mediaCount = params.messages.filter(
    (m) => !m.deleted && (m.media || m.voiceNote || /https?:\/\/[^\s<>)"']+/i.test(m.body)),
  ).length;
  const mutedUntil = params.mutedUntil ?? null;

  return {
    id: params.id,
    accountId: params.accountId,
    title: params.title,
    subtitle: params.subtitle,
    description: params.description,
    phoneNumber: params.phoneNumber,
    isGroup: params.isGroup,
    isSelfChat: params.isSelfChat,
    avatarColor: params.avatarColor,
    avatarUrl: params.avatarUrl,
    unreadCount: params.unreadCount,
    isPinned: params.isPinned,
    isArchived: params.isArchived ?? false,
    isMuted: Boolean(mutedUntil),
    mutedUntil,
    lastMessage: lastMessage ? structuredClone(lastMessage) : undefined,
    lastActivityAt: lastMessage?.createdAt ?? params.createdAt,
    presence: params.presence ?? 'offline',
    lastSeenAt: params.lastSeenAt,
    participants: params.participants,
    community: params.community,
    adminsOnly: params.adminsOnly,
    starredCount,
    mediaCount,
    createdAt: params.createdAt,
  };
}

function createZiadThread(): MessageSeed[] {
  const ziad = {
    senderId: 'user-ziad',
    senderName: 'Ziad Hany',
    senderColor: '#34D399',
    fromMe: false,
  };
  const me = {
    senderId: 'me',
    senderName: 'Karim Adel',
    senderColor: '#10B981',
    fromMe: true,
  };

  const pairs: Array<Omit<MessageSeed, 'id' | 'minutesAgo'>> = [
    { ...ziad, body: "يا كريم صحيت؟" },
    { ...me, body: "لسه صاحي حالاً" },
    { ...ziad, body: "النهاردة الكورة الساعة ٨، جاي؟" },
    { ...me, body: "أكيد. مين جاي؟" },
    { ...ziad, body: "أنا ويوسف ومصطفى واتنين من الجامعة" },
    { ...me, body: "تمام، ناقصنا جول كيبر 😂" },
    { ...ziad, body: "يوسف قال هيقف جول" },
    { ...me, body: "يبقى هنخسر" },
    { ...ziad, body: "Did you finish the statics sheet?" },
    { ...me, body: "Up to question 7. The last three are strange." },
    { ...ziad, body: "Question 9 is wrong in the PDF, the angle should be 30 not 60" },
    { ...me, body: "That explains two hours of my life" },
    { ...ziad, body: "😂😂" },
    { ...ziad, body: "The TA sent the fixed one: https://example.com/statics/sheet-4" },
    { ...me, body: "Thank you, I muted that group" },
    { ...ziad, body: "One sec" },
    { ...me, body: "وانت خلصت الـ report؟" },
    { ...ziad, body: "كتبت المقدمة بس" },
    { ...me, body: "ده تسليم بكرة يا ابني" },
    { ...ziad, body: "عارف، هخلصه بالليل" },
    { ...me, body: "Coffee first?", kind: 'image', media: { mediaId: 'media-ziad-21', kind: 'image', mimeType: 'image/svg+xml', fileName: 'coffee-brew.svg', caption: "Coffee first?", sizeBytes: 51_920, width: 1200, height: 800, thumbUrl: '/mock-media/coffee-brew.svg', fullUrl: '/mock-media/coffee-brew.svg' } },
    { ...ziad, body: "Where is this?" },
    { ...me, body: "The new place next to the library" },
    { ...ziad, body: "Looks good. How much is a flat white?" },
    { ...me, body: "85" },
    { ...ziad, body: "Okay, never mind" },
    { ...ziad, kind: 'voice', body: '', voiceNote: { mediaId: 'voice-ziad-27', url: 'mock://voice/ziad-27.ogg', mimeType: 'audio/ogg; codecs=opus', durationMs: 27000, waveform: makeWaveform(5, 32), listened: false } },
    { ...me, body: "Haha okay, tell your brother I said congratulations" },
    { ...ziad, body: "هقوله، الفرح يوم ١٥ ومش هقبل أعذار" },
    { ...me, body: "جاي طبعاً" },
    { ...ziad, body: "Do you still have my charger?" },
    { ...me, body: "The white one? Yes, it is in my bag" },
    { ...ziad, body: "Bring it today please, my laptop is at 9%" },
    { ...me, body: "Okay" },
    { ...ziad, body: "وصلت؟" },
    { ...me, body: "في المترو، قدامي ٣ محطات" },
    { ...ziad, body: "مستنيك عند البوابة" },
    { ...me, body: "تمام" },
    { ...ziad, body: "That lecture could have been an email" },
    { ...me, body: "I understood nothing after the first ten minutes" },
    { ...ziad, body: "Same. I took photos of the board, I will send them tonight" },
    { ...me, body: "You are a good person" },
    { ...ziad, body: "Movie on Thursday?" },
    { ...me, body: "Which one?" },
    { ...ziad, body: "Any of them, I just want to leave the house" },
    { ...me, body: "Thursday works. After 6" },
    { ...ziad, body: "Booked. Three seats, row F" },
    { ...me, body: "Three?" },
    { ...ziad, body: "Nour is coming too" },
    { ...me, body: "Nice" },
    { ...ziad, body: "كلمت ماما على العزومة؟" },
    { ...me, body: "آه، بتقولك هات أخوك معاك" },
    { ...ziad, body: "ربنا يخليهالك" },
    { ...me, body: "وبتسألك بتحب إيه" },
    { ...ziad, body: "أي حاجة من إيدها" },
    { ...me, body: "هقولها محشي" },
    { ...ziad, body: "❤️❤️" },
    { ...ziad, body: "صباح الخير. فاضي النهاردة بعد العصر؟" },
    { ...me, body: "The view from the bridge just now", kind: 'image', media: { mediaId: 'media-ziad-59', kind: 'image', mimeType: 'image/svg+xml', fileName: 'cairo-sunset.svg', caption: "The view from the bridge just now", sizeBytes: 51_920, width: 1200, height: 800, thumbUrl: '/mock-media/cairo-sunset.svg', fullUrl: '/mock-media/cairo-sunset.svg' }, reactions: [{ emoji: '😍', senderId: 'user-ziad', senderName: 'Ziad Hany', fromMe: false, updatedAt: isoMinutesAgo(30) }] },
    { ...ziad, body: "الله! دي متصورة بالموبايل؟ ابعتهالي بجودة عالية عشان أحطها خلفية", replyToMessageId: 'msg-ziad-59' },
    { ...ziad, kind: 'voice', body: '', voiceNote: { mediaId: 'voice-ziad-61', url: 'mock://voice/ziad-61.ogg', mimeType: 'audio/ogg; codecs=opus', durationMs: 34600, waveform: makeWaveform(17, 32), listened: false } },
    { ...me, body: "سمعتها. تمام، أعدي عليك الساعة ٦ ونروح سوا", replyToMessageId: 'msg-ziad-61', isStarred: true },
    { ...ziad, body: "Perfect. I will be downstairs, call me when you are close", reactions: [{ emoji: '👍', senderId: 'me', senderName: 'Karim Adel', fromMe: true, updatedAt: isoMinutesAgo(6) }] },
    { ...me, body: "تمام، ولو اتأخرت هبعتلك", editedAt: isoMinutesAgo(32) },
    { ...ziad, body: "And bring the charger this time 😅" },
    { ...me, body: "It is already in the bag" },
    { ...ziad, kind: 'sticker', body: '', media: { mediaId: 'media-ziad-sticker', kind: 'sticker', mimeType: 'image/svg+xml', caption: 'Sun in sunglasses', sizeBytes: 3_900, width: 256, height: 256, fullUrl: '/stickers/sun.svg' } },
    { ...me, kind: 'sticker', body: '', media: { mediaId: 'media-ziad-sticker-2', kind: 'sticker', mimeType: 'image/svg+xml', caption: 'Cat waving', sizeBytes: 2_900, width: 256, height: 256, fullUrl: '/stickers/cat-hello.svg', soundUrl: '/stickers/cat-hello.ogg' } },
    { ...ziad, kind: 'video', body: "From the boat yesterday", media: { mediaId: 'media-ziad-video', kind: 'video', mimeType: 'video/webm', fileName: 'nile-dusk.webm', caption: "From the boat yesterday", sizeBytes: 87_865, width: 640, height: 426, durationMs: 6000, thumbUrl: '/mock-media/nile-dusk.jpg', fullUrl: '/mock-media/nile-dusk.webm' } },
    { ...me, kind: 'video', body: '', media: { mediaId: 'media-ziad-gif', kind: 'video', gif: true, mimeType: 'video/webm', caption: 'Tea', sizeBytes: 13_786, width: 320, height: 240, durationMs: 2000, thumbUrl: '/mock-media/tea-time.jpg', fullUrl: '/mock-media/tea-time.webm' } },
  ];

  // The last ones are from today
  const todayOffsets = [96, 58, 55, 52, 41, 39, 33, 12, 9, 8, 7, 5, 4];
  const todayStartIdx = pairs.length - todayOffsets.length;

  return pairs.map((item, idx) => {
    const minutesAgo =
      idx >= todayStartIdx
        ? todayOffsets[idx - todayStartIdx]!
        : 1440 + (todayStartIdx - 1 - idx) * 14;
    return {
      ...item,
      id: `msg-ziad-${idx + 1}`,
      minutesAgo,
    };
  });
}

const PERSONAL_CONTACTS: Contact[] = [
  { id: 'user-ziad', displayName: 'Ziad Hany', phoneNumber: '+20 100 000 0001', about: 'At the gym, call instead', avatarColor: '#34D399', avatarUrl: '/avatars/sea.svg' },
  { id: 'user-sara', displayName: 'Sara Nabil', phoneNumber: '+20 100 000 0002', about: 'Voice messages are fine', avatarColor: '#F59E0B' },
  { id: 'user-youssef', displayName: 'Youssef Tariq', phoneNumber: '+20 100 000 0003', avatarColor: '#60A5FA', avatarUrl: '/avatars/peak.svg' },
  { id: 'direct-1000000021', displayName: 'Laila Samir', phoneNumber: '+20 100 000 0021', about: 'Back on Sunday', avatarColor: '#A78BFA' },
  { id: 'direct-1000000022', displayName: 'تامر فؤاد', phoneNumber: '+20 100 000 0022', about: 'مشغول، ابعت رسالة', avatarColor: '#E07A5F' },
  { id: 'direct-1000000023', displayName: 'منى حسين', phoneNumber: '+20 100 000 0023', avatarColor: '#F472B6' },
  { id: 'direct-1000000024', displayName: 'Bike shop', phoneNumber: '+20 100 000 0024', about: 'Open 10 to 8, closed on Fridays', avatarColor: '#2DD4BF' },
];

const WORK_CONTACTS: Contact[] = [
  { id: 'user-hana', displayName: 'Hana El-Sayed', phoneNumber: '+20 100 000 0007', avatarColor: '#F472B6' },
  { id: 'user-rami', displayName: 'Rami Adel', phoneNumber: '+20 100 000 0008', avatarColor: '#34D399' },
  { id: 'direct-1000000025', displayName: 'Print shop', phoneNumber: '+20 100 000 0025', about: 'Orders before 5 pm', avatarColor: '#60A5FA' },
];

function personalChannels(): Array<Channel & { posts: ChannelPost[] }> {
  const make = (about: Omit<Channel, 'last'>, posts: Array<Partial<ChannelPost> & { ago: number }>) => ({
    ...about,
    link: `https://whatsapp.com/channel/0029Va${about.id.replace(/\W/g, '')}`,
    posts: posts.map(({ ago, ...post }, i): ChannelPost => ({
      id: `${about.id}-${i}`, serverId: 100 + i, chatId: about.id, accountId: 'acc-personal', senderId: about.id, fromMe: false, kind: 'text', body: '', dir: 'ltr',
      status: 'delivered', reactions: [], isStarred: false, createdAt: isoMinutesAgo(ago), ...post,
    })),
  });
  const photo = (mediaId: string, fullUrl: string): Partial<ChannelPost> => ({
    kind: 'image', media: { mediaId, kind: 'image', mimeType: 'image/svg+xml', sizeBytes: 9000, width: 1200, height: 800, fullUrl, thumbUrl: fullUrl },
  });
  return [
    make({ id: 'channel-ferry', name: 'Nile Ferry Times', description: 'Departures, delays and the odd photo from the deck.', avatarUrl: '/avatars/sea.svg', followers: 18_420, verified: true, following: true, unread: 2 }, [
      ...Array.from({ length: 34 }, (_, i) => ({ ago: 60 * 24 * (36 - i), body: `Line ${1 + (i % 3)}: every ${20 + (i % 2) * 10} minutes today.`, views: 6000 + i * 31, counts: { '👍': 12 + i } })),
      { ago: 1500, ...photo('ferry-1', '/mock-media/cairo-sunset.svg'), body: 'Last boat of the day, from the upper deck.', views: 9120, counts: { '❤️': 412, '😮': 38, '👍': 96 } },
      { ago: 190, body: '*Line 2 is late*\nThe dock at Maadi is being repaired. Boats leave from the south side until 20:00.', views: 7704, counts: { '👍': 58, '😢': 21 } },
      { ago: 22, body: 'خط ٢ رجع لميعاده الطبيعي. شكرًا لصبركم.', dir: 'rtl' as const, views: 2310, counts: { '🙏': 44, '❤️': 19 } },
    ]),
    make({ id: 'channel-robots', name: 'Small Robots Weekly', description: 'One small robot, every week.', avatarUrl: '/avatars/robot.svg', followers: 3105, following: true }, [
      { ago: 4300, body: 'This week: a line follower with two motors and *no* microcontroller.', views: 1893, counts: { '😮': 77, '👍': 40 } },
      { ago: 4290, kind: 'video', media: { mediaId: 'robots-1', kind: 'video', mimeType: 'video/webm', sizeBytes: 90000, width: 640, height: 426, durationMs: 6000, fullUrl: '/mock-media/nile-dusk.webm', thumbUrl: '/mock-media/nile-dusk.jpg' }, views: 1622 },
      { ago: 4280, kind: 'voice', voiceNote: { mediaId: 'robots-2', url: 'mock://voice/robots.ogg', mimeType: 'audio/ogg; codecs=opus', durationMs: 21000, waveform: makeWaveform(9, 32), listened: true }, views: 1401 },
    ]),
    make({ id: 'channel-kitchen', name: 'Kitchen Table', description: 'Recipes for one pot and one evening.', avatarUrl: '/avatars/cup.svg', followers: 902 }, [
      { ago: 800, ...photo('kitchen-1', '/mock-media/coffee-brew.svg'), body: 'Coffee first. Lentils after.', views: 512, counts: { '😂': 14 } },
    ]),
  ];
}

function personalStatuses(): StatusPerson[] {
  const post = (id: string, senderId: string, minutes: number, more: Partial<StatusPost>): StatusPost => ({
    id, chatId: 'status@broadcast', accountId: 'acc-personal', senderId, senderName: { 'user-ziad': 'Ziad Hany', 'user-youssef': 'Youssef Tariq', 'direct-1000000023': 'منى حسين' }[senderId], fromMe: senderId === 'me', kind: 'text', body: '', dir: 'ltr',
    status: 'sent', reactions: [], isStarred: false, createdAt: isoMinutesAgo(minutes), ...more,
  });
  const photo = (mediaId: string, fullUrl: string, width: number, height: number): Partial<StatusPost> => ({
    kind: 'image', media: { mediaId, kind: 'image', mimeType: 'image/svg+xml', sizeBytes: 9000, width, height, fullUrl, thumbUrl: fullUrl },
  });
  return [
    { id: 'me', name: 'Karim Adel', posts: [
      post('status-me-1', 'me', 200, { body: 'Selling my old desk lamp, ask me', background: '#2a5d8a', seen: true, viewers: [
        { id: 'user-ziad', name: 'Ziad Hany', avatarUrl: '/avatars/sea.svg', at: isoMinutesAgo(150) },
        { id: 'user-sara', name: 'Sara Nabil', at: isoMinutesAgo(90) },
      ] }),
    ] },
    { id: 'user-ziad', name: 'Ziad Hany', avatarUrl: '/avatars/sea.svg', posts: [
      post('status-ziad-1', 'user-ziad', 95, { ...photo('status-ziad-1', '/mock-media/cairo-sunset.svg', 1200, 800), body: 'From the roof, five minutes ago' }),
      post('status-ziad-2', 'user-ziad', 90, { kind: 'video', media: { mediaId: 'status-ziad-2', kind: 'video', mimeType: 'video/webm', sizeBytes: 90000, width: 640, height: 360, durationMs: 6000, fullUrl: '/mock-media/nile-dusk.webm', thumbUrl: '/mock-media/nile-dusk.jpg' } }),
      post('status-ziad-3', 'user-ziad', 20, { body: 'Who is up for the felucca on Friday?', background: '#1f6f54' }),
    ] },
    { id: 'direct-1000000023', name: 'منى حسين', posts: [
      post('status-mona-1', 'direct-1000000023', 47, { body: 'أول مرة أعمل كنافة وطلعت حلوة ☺️', dir: 'rtl', background: '#8c3f5c' }),
    ] },
    { id: 'user-youssef', name: 'Youssef Tariq', avatarUrl: '/avatars/peak.svg', posts: [
      post('status-youssef-1', 'user-youssef', 600, { ...photo('status-youssef-1', '/mock-media/coffee-brew.svg', 1200, 800), seen: true }),
    ] },
  ];
}

export const DEMO_STICKERS: ClipChoice[] = [
  { id: 'sticker-sun', label: 'Sun in sunglasses', url: '/stickers/sun.svg', mimeType: 'image/svg+xml', sizeBytes: 3869, width: 256, height: 256 },
  { id: 'sticker-cat-hello', label: 'Cat waving', url: '/stickers/cat-hello.svg', soundUrl: '/stickers/cat-hello.ogg', mimeType: 'image/svg+xml', sizeBytes: 2847, width: 256, height: 256 },
  { id: 'sticker-heart', label: 'Beating heart', url: '/stickers/heart.svg', soundUrl: '/stickers/heart.ogg', mimeType: 'image/svg+xml', sizeBytes: 1169, width: 256, height: 256 },
  { id: 'sticker-yes', label: 'Yes', url: '/stickers/yes.svg', soundUrl: '/stickers/yes.ogg', mimeType: 'image/svg+xml', sizeBytes: 883, width: 256, height: 256 },
  { id: 'sticker-tea', label: 'Glass of tea', url: '/stickers/tea.svg', mimeType: 'image/svg+xml', sizeBytes: 2333, width: 256, height: 256 },
  { id: 'sticker-koshari', label: 'Bowl of koshari', url: '/stickers/koshari.svg', mimeType: 'image/svg+xml', sizeBytes: 2101, width: 256, height: 256 },
  { id: 'sticker-felucca', label: 'Felucca on the Nile', url: '/stickers/felucca.svg', mimeType: 'image/svg+xml', sizeBytes: 2014, width: 256, height: 256 },
  { id: 'sticker-cat-asleep', label: 'Cat asleep', url: '/stickers/cat-asleep.svg', soundUrl: '/stickers/cat-asleep.ogg', mimeType: 'image/svg+xml', sizeBytes: 3619, width: 256, height: 256 },
];

export const DEMO_GIFS: ClipChoice[] = [
  { id: 'gif-cat-nod', label: 'Cat nodding, yes', url: '/mock-media/cat-nod.webm', thumbUrl: '/mock-media/cat-nod.jpg', mimeType: 'video/webm', sizeBytes: 14541, width: 320, height: 240, durationMs: 1200 },
  { id: 'gif-confetti', label: 'Confetti, done', url: '/mock-media/confetti.webm', thumbUrl: '/mock-media/confetti.jpg', mimeType: 'video/webm', sizeBytes: 83337, width: 320, height: 240, durationMs: 2000 },
  { id: 'gif-tea-time', label: 'Tea', url: '/mock-media/tea-time.webm', thumbUrl: '/mock-media/tea-time.jpg', mimeType: 'video/webm', sizeBytes: 13786, width: 320, height: 240, durationMs: 2000 },
  { id: 'gif-felucca', label: 'Felucca on the Nile', url: '/mock-media/felucca.webm', thumbUrl: '/mock-media/felucca.jpg', mimeType: 'video/webm', sizeBytes: 18928, width: 320, height: 240, durationMs: 2600 },
];

export function createInitialFixtureState(): InitialFixtureState {
  const mePersonal: ChatParticipant = {
    id: 'me',
    displayName: 'Karim Adel',
    phoneNumber: '+20 100 000 0000',
    avatarColor: '#10B981',
    role: 'admin',
  };

  const ziadParticipant: ChatParticipant = {
    id: 'user-ziad',
    displayName: 'Ziad Hany',
    phoneNumber: '+20 100 000 0001',
    avatarColor: '#34D399',
    role: 'admin',
  };

  const saraParticipant: ChatParticipant = {
    id: 'user-sara',
    displayName: 'Sara Nabil',
    phoneNumber: '+20 100 000 0002',
    avatarColor: '#F59E0B',
    role: 'member',
  };

  const youssefParticipant: ChatParticipant = {
    id: 'user-youssef',
    displayName: 'Youssef Tariq',
    phoneNumber: '+20 100 000 0003',
    avatarColor: '#60A5FA',
    role: 'member',
  };

  const nourParticipant: ChatParticipant = {
    id: 'user-nour',
    displayName: 'Nour Hassan',
    phoneNumber: '+20 100 000 0004',
    avatarColor: '#F472B6',
    role: 'member',
  };

  // --- ACCOUNT 1: PERSONAL ---
  const ziadMessages = buildMessages('acc-personal', 'chat-ziad', createZiadThread());

  const familyMessages = buildMessages('acc-personal', 'chat-family', [
    {
      id: 'msg-fam-1',
      senderId: 'user-mama',
      senderName: 'ماما',
      senderColor: '#F472B6',
      fromMe: false,
      body: 'صباح الخير يا حبايبي، أخباركم إيه النهاردة؟',
      minutesAgo: 310,
    },
    {
      id: 'msg-fam-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'صباح النور يا ماما! الحمد لله كله تمام، لسه مخلص محاضرة الصبح.',
      minutesAgo: 295,
    },
    {
      id: 'msg-fam-3',
      senderId: 'user-baba',
      senderName: 'بابا',
      senderColor: '#60A5FA',
      fromMe: false,
      kind: 'image',
      body: 'صورة الغروب النهاردة على النيل قبل المغرب بشوية',
      media: {
        mediaId: 'media-fam-cairo',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'cairo-sunset.svg',
        caption: 'غروب القاهرة على النيل',
        sizeBytes: 38_420,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/cairo-sunset.svg',
        fullUrl: '/mock-media/cairo-sunset.svg',
      },
      reactions: [
        {
          emoji: '❤️',
          senderId: 'me',
          senderName: 'Karim Adel',
          fromMe: true,
          updatedAt: isoMinutesAgo(235),
        },
      ],
      minutesAgo: 240,
    },
    {
      id: 'msg-fam-4',
      senderId: 'user-salma',
      senderName: 'سلمى',
      senderColor: '#A78BFA',
      fromMe: false,
      kind: 'poll',
      body: 'غدا الجمعة فين؟',
      poll: {
        question: 'غدا الجمعة فين؟',
        multiSelect: false,
        totalVotes: 4,
        options: [
          {
            id: 'opt-fam-1',
            label: 'في البيت مع تيتة',
            voterIds: ['user-mama', 'user-baba'],
            votedByMe: false,
          },
          {
            id: 'opt-fam-2',
            label: 'مطعم على النيل في المعادي',
            voterIds: ['user-salma', 'me'],
            votedByMe: true,
          },
          {
            id: 'opt-fam-3',
            label: 'سمك في الزمالك',
            voterIds: [],
            votedByMe: false,
          },
        ],
      },
      minutesAgo: 120,
    },
    {
      id: 'msg-fam-5',
      senderId: 'user-mama',
      senderName: 'ماما',
      senderColor: '#F472B6',
      fromMe: false,
      kind: 'voice',
      body: '',
      voiceNote: {
        mediaId: 'voice-fam-1',
        url: 'mock://voice/mama-friday.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs: 36_000,
        waveform: makeWaveform(7, 32),
        listened: false,
      },
      minutesAgo: 24,
    },
    {
      id: 'msg-fam-6',
      senderId: 'user-salma',
      senderName: 'سلمى',
      senderColor: '#A78BFA',
      fromMe: false,
      body: 'يا كريم متنساش تجيب معاك الكاميرا وأنت جاي بكرة 📸',
      minutesAgo: 18,
    },
    {
      id: 'msg-fam-7',
      senderId: 'user-baba',
      senderName: 'بابا',
      senderColor: '#60A5FA',
      fromMe: false,
      body: 'تمام يبقى نتقابل الساعة 2:30 بإذن الله.',
      minutesAgo: 12,
    },
  ]);

  const coreTeamMessages = buildMessages('acc-personal', 'chat-lanner-core', [
    {
      id: 'msg-core-plan',
      senderId: 'user-sara',
      senderName: 'Sara Nabil',
      senderColor: '#F59E0B',
      fromMe: false,
      kind: 'document',
      body: 'The plan so far, tell me what is missing',
      media: {
        mediaId: 'media-core-plan',
        kind: 'document',
        mimeType: 'application/pdf',
        fileName: 'Winter event plan.pdf',
        caption: 'The plan so far, tell me what is missing',
        sizeBytes: 20_207,
        width: 680,
        height: 962,
        pageCount: 3,
        thumbUrl: '/mock-media/winter-event-plan.jpg',
        fullUrl: '/mock-media/winter-event-plan.pdf',
      },
      minutesAgo: 248,
    },
    {
      id: 'msg-core-1',
      senderId: 'user-sara',
      senderName: 'Sara Nabil',
      senderColor: '#F59E0B',
      fromMe: false,
      kind: 'image',
      body: 'First version of the poster. Too much yellow?',
      media: {
        mediaId: 'media-core-tokens',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'poster.svg',
        caption: 'Poster, first version',
        sizeBytes: 46_110,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/poster.svg',
        fullUrl: '/mock-media/poster.svg',
      },
      reactions: [
        {
          emoji: '🔥',
          senderId: 'user-ziad',
          senderName: 'Ziad Hany',
          fromMe: false,
          updatedAt: isoMinutesAgo(190),
        },
      ],
      minutesAgo: 245,
    },
    {
      id: 'msg-core-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'I like the yellow. The title could be bigger',
      replyToMessageId: 'msg-core-1',
      minutesAgo: 220,
    },
    {
      id: 'msg-core-3',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      kind: 'image',
      body: 'The hall plan is attached, we get the stage from 2 pm',
      media: {
        mediaId: 'media-core-arch',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'hall-plan.svg',
        caption: 'Hall plan',
        sizeBytes: 42_680,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/hall-plan.svg',
        fullUrl: '/mock-media/hall-plan.svg',
      },
      minutesAgo: 165,
    },
    {
      id: 'msg-core-4',
      senderId: 'user-ziad',
      senderName: 'Ziad Hany',
      senderColor: '#34D399',
      fromMe: false,
      kind: 'poll',
      body: 'What do we eat after?',
      poll: {
        question: 'What do we eat after?',
        multiSelect: true,
        totalVotes: 5,
        options: [
          {
            id: 'opt-core-1',
            label: 'Koshari',
            voterIds: ['user-ziad', 'me', 'user-sara'],
            votedByMe: true,
          },
          {
            id: 'opt-core-2',
            label: 'Pizza',
            voterIds: ['user-youssef'],
            votedByMe: false,
          },
          {
            id: 'opt-core-3',
            label: 'Whatever is closest',
            voterIds: ['user-sara'],
            votedByMe: false,
          },
        ],
      },
      minutesAgo: 123,
    },
    {
      id: 'msg-core-5',
      senderId: 'user-sara',
      senderName: 'Sara Nabil',
      senderColor: '#F59E0B',
      fromMe: false,
      kind: 'voice',
      body: '',
      voiceNote: {
        mediaId: 'voice-core-1',
        url: 'mock://voice/sara-motion-notes.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs: 22_500,
        waveform: makeWaveform(15, 32),
        listened: false,
      },
      minutesAgo: 70,
    },
    {
      id: 'msg-core-6',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      body: 'The printer closes at 5, so I need the final file before 4 🙏',
      minutesAgo: 55,
    },
  ]);

  const nourMessages = buildMessages('acc-personal', 'chat-nour', [
    {
      id: 'msg-nour-1',
      senderId: 'user-nour',
      senderName: 'Nour Hassan',
      senderColor: '#F472B6',
      fromMe: false,
      kind: 'image',
      body: 'Morning V60 before tackling the lab report ☕',
      media: {
        mediaId: 'media-nour-coffee',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'coffee-brew.svg',
        caption: 'Ethiopia Yirgacheffe — 18g to 300ml',
        sizeBytes: 34_890,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/coffee-brew.svg',
        fullUrl: '/mock-media/coffee-brew.svg',
      },
      minutesAgo: 410,
    },
    {
      id: 'msg-nour-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'أجمل بداية يوم! جربت الـ Yirgacheffe الأسبوع اللي فات وكان تحفة.',
      minutesAgo: 395,
    },
    {
      id: 'msg-nour-3',
      senderId: 'user-nour',
      senderName: 'Nour Hassan',
      senderColor: '#F472B6',
      fromMe: false,
      kind: 'voice',
      body: '',
      voiceNote: {
        mediaId: 'voice-nour-1',
        url: 'mock://voice/nour-notes.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs: 19_800,
        waveform: makeWaveform(19, 32),
        listened: false,
      },
      minutesAgo: 222,
    },
    {
      id: 'msg-nour-3b',
      senderId: 'user-nour',
      senderName: 'Nour Hassan',
      senderColor: '#F472B6',
      fromMe: false,
      kind: 'voice',
      body: '',
      voiceNote: {
        mediaId: 'voice-nour-2',
        url: 'mock://voice/nour-notes-2.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs: 9_400,
        waveform: makeWaveform(7, 32),
        listened: false,
      },
      minutesAgo: 221,
    },
    {
      id: 'msg-nour-slides',
      senderId: 'user-nour',
      senderName: 'Nour Hassan',
      senderColor: '#F472B6',
      fromMe: false,
      kind: 'document',
      body: '',
      media: {
        mediaId: 'media-nour-slides',
        kind: 'document',
        mimeType: 'application/pdf',
        fileName: 'How bridges carry weight.pdf',
        sizeBytes: 17_065,
        width: 680,
        height: 383,
        pageCount: 5,
        thumbUrl: '/mock-media/bridges-draft.jpg',
        fullUrl: '/mock-media/bridges-draft.pdf',
      },
      minutesAgo: 193,
    },
    {
      id: 'msg-nour-4',
      senderId: 'user-nour',
      senderName: 'Nour Hassan',
      senderColor: '#F472B6',
      fromMe: false,
      body: 'كريم، هنراجع الـ slides بتاعة الـ presentation الساعة 7 ولا نخليها 8؟',
      minutesAgo: 192,
    },
  ]);

  // A made-up community: announcements, a busy group, quiet ones and a muted one
  const club: ChatCommunity = { id: 'community-robotics', title: 'Robotics Club', avatarUrl: '/avatars/robot.svg' };
  type ClubGroup = { id: string; title: string; unread?: number; muted?: boolean; adminsOnly?: boolean; said: Array<[who: number, body: string, minutesAgo: number]> };
  const clubGroups: ClubGroup[] = [
    { id: 'chat-club-news', title: 'Announcements', unread: 1, adminsOnly: true, said: [[0, 'The lab is open until 9 pm all this week.', 1500], [0, 'Test day is on Saturday at 10. Bring your own laptop and a charger.', 52]] },
    { id: 'chat-club-rover', title: 'Rover build', unread: 4, said: [[7, 'The new wheels are here', 95], [12, 'المواتير وصلت كمان، هنركبها بكرة؟', 84], [7, 'Yes, after the lecture. Who has the 4 mm hex key?', 70], [21, 'I do. I will leave it on the bench', 47]] },
    { id: 'chat-club-code', title: 'Code and vision', said: [[16, 'Camera runs at 60 fps now', 420], [-1, 'Nice. Did you change the exposure too?', 410], [16, 'Only the format. Exposure is next', 402]] },
    { id: 'chat-club-money', title: 'Sponsors', said: [[30, 'Two companies said yes, one is still thinking', 1700]] },
    { id: 'chat-club-fun', title: 'Off topic', unread: 38, muted: true, said: [[25, 'Who is up for football on Thursday?', 160], [33, 'أنا جاي 😂', 131]] },
  ];
  const clubMessages = (g: ClubGroup) =>
    buildMessages('acc-personal', g.id, g.said.map(([who, body, minutesAgo], i) => ({
      id: `msg-${g.id}-${i}`,
      senderId: who < 0 ? 'me' : CLASSMATES[who]!.id,
      senderName: who < 0 ? 'Karim Adel' : CLASSMATES[who]!.displayName,
      fromMe: who < 0,
      body,
      minutesAgo,
    })));
  const clubChat = (g: ClubGroup) =>
    createChatDetails({
      id: g.id,
      accountId: 'acc-personal',
      title: g.title,
      isGroup: true,
      avatarColor: '#0D9488',
      unreadCount: g.unread ?? 0,
      isPinned: false,
      mutedUntil: g.muted ? '2099-12-31T23:59:59Z' : null,
      participants: [mePersonal, { ...CLASSMATES[0]!, role: 'admin' }, ...CLASSMATES.slice(1, 40)],
      messages: clubMessages(g),
      createdAt: isoMinutesAgo(50_000),
      community: club,
      adminsOnly: g.adminsOnly,
    });

  const cse131Messages = buildMessages('acc-personal', 'chat-cse131', [
    {
      id: 'msg-cse-1',
      senderId: 'user-ziad',
      senderName: 'Ziad Hany',
      senderColor: '#38BDF8',
      fromMe: false,
      body: 'Reminder: Lab 6 on smart pointers and RAII is due Thursday at 23:59.',
      reactions: classReactions(),
      minutesAgo: 1920,
    },
    {
      id: 'msg-cse-2',
      senderId: 'user-mostafa',
      senderName: 'Mostafa Ali',
      senderColor: '#FB923C',
      fromMe: false,
      body: 'حد عنده مشكلة في Valgrind لما بنستخدم std::unique_ptr مع linked list؟',
      minutesAgo: 1890,
    },
    {
      id: 'msg-cse-3',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Watch out for deep recursion in the default destructor — iterate through next pointers in ~List() to avoid stack overflow. Reference: https://en.cppreference.com/w/cpp/memory/unique_ptr',
      link: madeUpPreview('https://en.cppreference.com/w/cpp/memory/unique_ptr') ?? undefined,
      reactions: [
        {
          emoji: '🙏',
          senderId: 'user-mostafa',
          senderName: 'Mostafa Ali',
          fromMe: false,
          updatedAt: isoMinutesAgo(365),
        },
      ],
      minutesAgo: 1875,
    },
    {
      id: 'msg-cse-4',
      senderId: 'user-tarek',
      senderName: 'Tarek Samir',
      senderColor: '#38BDF8',
      fromMe: false,
      body: 'Good tip! Also compile with -Wall -Wextra -fsanitize=address before submitting.',
      minutesAgo: 1840,
    },
  ]);

  const youssefMessages = buildMessages('acc-personal', 'chat-youssef', [
    {
      id: 'msg-yous-1',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      body: 'Are you selling the old monitor or giving it to your brother?',
      minutesAgo: 3390,
    },
    {
      id: 'msg-yous-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Selling it. 24 inch, no scratches, box and cables included',
      editedAt: isoMinutesAgo(275),
      minutesAgo: 3380,
    },
    {
      id: 'msg-yous-3',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      body: 'This message was deleted',
      deleted: true,
      deletedScope: 'everyone',
      minutesAgo: 3320,
    },
    {
      id: 'msg-yous-4',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      body: 'My cousin wants it. Can he come and see it on Saturday?',
      minutesAgo: 3315,
    },
  ]);

  const savedNotesMessages = buildMessages('acc-personal', 'chat-saved', [
    {
      id: 'msg-saved-1',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Milk, bread, eggs, the small light bulbs, batteries AA',
      isStarred: true,
      minutesAgo: 5120,
    },
    {
      id: 'msg-saved-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'رقم الموظف في السجل المدني: الشباك رقم ٤، من ٩ لحد ١٢',
      minutesAgo: 5000,
    },
    {
      id: 'msg-saved-3',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Recipe to try: https://example.com/recipes/koshari',
      link: madeUpPreview('https://example.com/recipes/koshari') ?? undefined,
      minutesAgo: 4680,
    },
  ]);

  const deliveryMessages = buildMessages('acc-personal', 'chat-delivery', [
    {
      id: 'msg-del-1',
      senderId: 'user-courier',
      senderName: 'Old Delivery',
      senderColor: '#78716C',
      fromMe: false,
      body: 'تم تسليم الطلب رقم #48219 بنجاح. شكراً لاستخدامكم الخدمة.',
      minutesAgo: 4_320,
    },
    {
      id: 'msg-del-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#10B981',
      fromMe: true,
      body: 'شكراً جزيلاً!',
      minutesAgo: 4_310,
    },
  ]);

  const personalChats: Record<ChatId, ChatDetails> = {
    'chat-ziad': createChatDetails({
      id: 'chat-ziad',
      avatarUrl: '/avatars/sea.svg',
      accountId: 'acc-personal',
      title: 'Ziad Hany',
      subtitle: 'Online',
      description: 'At the gym, call instead',
      phoneNumber: '+20 100 000 0001',
      isGroup: false,
      avatarColor: '#10B981',
      unreadCount: 0,
      isPinned: true,
      presence: 'online',
      participants: [mePersonal, ziadParticipant],
      messages: ziadMessages,
      createdAt: isoMinutesAgo(10_000),
    }),
    'chat-family': createChatDetails({
      id: 'chat-family',
      avatarUrl: '/avatars/home.svg',
      accountId: 'acc-personal',
      title: 'العائلة — Family',
      subtitle: 'ماما، بابا، سلمى، كريم',
      description: 'جروب العائلة — أخبار وتجمعات الجمعة.',
      isGroup: true,
      avatarColor: '#D97706',
      unreadCount: 3,
      isPinned: true,
      participants: [
        mePersonal,
        { id: 'user-mama', displayName: 'ماما', phoneNumber: '+20 100 000 0043', avatarColor: '#F472B6', role: 'admin' },
        { id: 'user-baba', displayName: 'بابا', phoneNumber: '+20 100 000 0044', avatarColor: '#60A5FA', role: 'admin' },
        { id: 'user-salma', displayName: 'سلمى', phoneNumber: '+20 100 000 0045', avatarColor: '#A78BFA', role: 'member' },
      ],
      messages: familyMessages,
      createdAt: isoMinutesAgo(80_000),
    }),
    'chat-saved': createChatDetails({
      id: 'chat-saved',
      accountId: 'acc-personal',
      title: 'Saved Notes',
      subtitle: 'Message yourself',
      description: 'Notes to yourself',
      phoneNumber: '+20 100 000 0000',
      isGroup: false,
      isSelfChat: true,
      avatarColor: '#059669',
      unreadCount: 0,
      isPinned: true,
      presence: 'online',
      participants: [mePersonal],
      messages: savedNotesMessages,
      createdAt: isoMinutesAgo(50_000),
    }),
    'chat-lanner-core': createChatDetails({
      id: 'chat-lanner-core',
      avatarUrl: '/avatars/lights.svg',
      accountId: 'acc-personal',
      title: 'Winter Event Team',
      subtitle: 'Karim, Ziad, Sara, Youssef',
      description: 'Everything for the winter event on the 28th.',
      isGroup: true,
      avatarColor: '#0D9488',
      unreadCount: 2,
      isPinned: false,
      participants: [mePersonal, ziadParticipant, saraParticipant, youssefParticipant],
      messages: coreTeamMessages,
      createdAt: isoMinutesAgo(25_000),
    }),
    'chat-nour': createChatDetails({
      id: 'chat-nour',
      avatarUrl: '/avatars/cup.svg',
      accountId: 'acc-personal',
      title: 'Nour Hassan',
      subtitle: 'Last seen recently',
      description: '☕ and deadlines',
      phoneNumber: '+20 100 000 0004',
      isGroup: false,
      avatarColor: '#EC4899',
      unreadCount: 1,
      isPinned: false,
      lastSeenAt: isoMinutesAgo(39),
      participants: [mePersonal, nourParticipant],
      messages: nourMessages,
      createdAt: isoMinutesAgo(30_000),
    }),
    'chat-cse131': createChatDetails({
      id: 'chat-cse131',
      accountId: 'acc-personal',
      title: 'CSE 131 Study Group',
      subtitle: 'Karim, Ziad, Mostafa',
      description: 'Course discussion for CSE 131 — Data Structures & C++.',
      isGroup: true,
      avatarColor: '#3B82F6',
      unreadCount: 0,
      isPinned: false,
      mutedUntil: '2026-12-31T23:59:59Z',
      participants: [
        mePersonal,
        { id: 'user-tarek', displayName: 'Tarek Samir', phoneNumber: '+20 100 000 0041', avatarColor: '#38BDF8', role: 'admin' },
        { id: 'user-mostafa', displayName: 'Mostafa Ali', phoneNumber: '+20 100 000 0042', avatarColor: '#FB923C', role: 'member' },
        ...CLASSMATES,
      ],
      messages: cse131Messages,
      createdAt: isoMinutesAgo(40_000),
    }),
    ...Object.fromEntries(clubGroups.map((g) => [g.id, clubChat(g)])),
    'chat-youssef': createChatDetails({
      id: 'chat-youssef',
      avatarUrl: '/avatars/peak.svg',
      accountId: 'acc-personal',
      title: 'Youssef Tariq',
      subtitle: 'Last seen 1h ago',
      description: 'Hey there! I am using WhatsApp.',
      phoneNumber: '+20 100 000 0003',
      isGroup: false,
      avatarColor: '#6366F1',
      unreadCount: 0,
      isPinned: false,
      lastSeenAt: isoMinutesAgo(60),
      participants: [mePersonal, youssefParticipant],
      messages: youssefMessages,
      createdAt: isoMinutesAgo(20_000),
    }),
    'chat-delivery': createChatDetails({
      id: 'chat-delivery',
      accountId: 'acc-personal',
      title: 'Old Delivery',
      subtitle: 'Archived conversation',
      description: 'Courier',
      phoneNumber: '+20 100 000 0005',
      isGroup: false,
      avatarColor: '#78716C',
      unreadCount: 0,
      isPinned: false,
      isArchived: true,
      participants: [
        mePersonal,
        { id: 'user-courier', displayName: 'Old Delivery', phoneNumber: '+20 100 000 0046', avatarColor: '#78716C', role: 'member' },
      ],
      messages: deliveryMessages,
      createdAt: isoMinutesAgo(15_000),
    }),
  };

  const personalMessagesByChat: Record<ChatId, MessageRecord[]> = {
    'chat-ziad': ziadMessages,
    'chat-family': familyMessages,
    'chat-saved': savedNotesMessages,
    'chat-lanner-core': coreTeamMessages,
    'chat-nour': nourMessages,
    'chat-cse131': cse131Messages,
    ...Object.fromEntries(clubGroups.map((g) => [g.id, clubMessages(g)])),
    'chat-youssef': youssefMessages,
    'chat-delivery': deliveryMessages,
  };

  const personalTotalMessages = Object.values(personalMessagesByChat).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const personalTotalMedia = Object.values(personalMessagesByChat).reduce(
    (sum, list) => sum + list.filter((m) => Boolean(m.media || m.voiceNote)).length,
    0,
  );

  const personalBackups: BackupInfo[] = [
    {
      id: 'bkp-personal-002',
      accountId: 'acc-personal',
      accountName: 'Personal',
      filePath: '~/Lanner/backups/personal-2026-12-19.lannerbak.enc',
      sizeBytes: 18_420_910,
      messageCount: personalTotalMessages,
      mediaCount: personalTotalMedia,
      chatCount: Object.keys(personalChats).length,
      encrypted: true,
      includesMedia: true,
      sha256: '4d9f62e1a91b88f0c73a2104e85bc649f2814c01de3a9071a6c2f5b48e1930ab',
      createdAt: '2026-12-19T22:15:00Z',
    },
    {
      id: 'bkp-personal-001',
      accountId: 'acc-personal',
      accountName: 'Personal',
      filePath: '~/Lanner/backups/personal-2026-12-12.lannerbak',
      sizeBytes: 6_148_200,
      messageCount: personalTotalMessages - 18,
      mediaCount: 0,
      chatCount: Object.keys(personalChats).length - 1,
      encrypted: false,
      includesMedia: false,
      sha256: '81bc3e02d4fa9175c6e0a2398b7f1120c9a452e773f1908ad6b4201f7c8e5412',
      createdAt: '2026-12-12T20:00:00Z',
    },
  ];

  // --- ACCOUNT 2: WORK ---
  const meWork: ChatParticipant = {
    id: 'me',
    displayName: 'Karim Adel',
    phoneNumber: '+20 100 000 0006',
    avatarColor: '#F59E0B',
    role: 'admin',
  };

  const designGuildMessages = buildMessages('acc-work', 'chat-design-guild', [
    {
      id: 'msg-guild-1',
      senderId: 'user-layla',
      senderName: 'Layla Mansour',
      senderColor: '#F59E0B',
      fromMe: false,
      kind: 'image',
      body: 'The two label designs for the new coffee bags. Which one do we print?',
      media: {
        mediaId: 'media-guild-tokens',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'labels.svg',
        caption: 'Label designs, version 3',
        sizeBytes: 46_110,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/labels.svg',
        fullUrl: '/mock-media/labels.svg',
      },
      minutesAgo: 220,
    },
    {
      id: 'msg-guild-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#F59E0B',
      fromMe: true,
      body: 'The second one. You can read it from the other side of the shop',
      minutesAgo: 190,
    },
    {
      id: 'msg-guild-3',
      senderId: 'user-tarek',
      senderName: 'Tarek Zaki',
      senderColor: '#34D399',
      fromMe: false,
      kind: 'image',
      body: 'This is the desk we could use for the photos on Tuesday',
      media: {
        mediaId: 'media-guild-desk',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'desk.svg',
        caption: 'Desk for the photos',
        sizeBytes: 51_920,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/desk.svg',
        fullUrl: '/mock-media/desk.svg',
      },
      minutesAgo: 95,
    },
    {
      id: 'msg-guild-4',
      senderId: 'user-layla',
      senderName: 'Layla Mansour',
      senderColor: '#F59E0B',
      fromMe: false,
      kind: 'poll',
      body: 'Where do we take the photos?',
      poll: {
        question: 'Where do we take the photos?',
        multiSelect: false,
        totalVotes: 3,
        options: [
          {
            id: 'opt-guild-1',
            label: 'In the shop, before opening',
            voterIds: ['user-layla', 'user-tarek'],
            votedByMe: false,
          },
          {
            id: 'opt-guild-2',
            label: 'At the studio',
            voterIds: ['me'],
            votedByMe: true,
          },
        ],
      },
      minutesAgo: 28,
    },
    {
      id: 'msg-guild-5',
      senderId: 'user-tarek',
      senderName: 'Tarek Zaki',
      senderColor: '#34D399',
      fromMe: false,
      body: 'Then I need the bags by Thursday, please',
      minutesAgo: 14,
    },
  ]);

  const khaledMessages = buildMessages('acc-work', 'chat-khaled', [
    {
      id: 'msg-khaled-1',
      senderId: 'user-khaled',
      senderName: 'Dr. Khaled Mansour',
      senderColor: '#38BDF8',
      fromMe: false,
      body: 'السلام عليكم يا كريم، قريت التقرير. التنظيم ممتاز جداً.',
      minutesAgo: 310,
    },
    {
      id: 'msg-khaled-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#F59E0B',
      fromMe: true,
      body: 'وعليكم السلام يا دكتور، شكراً لحضرتك! ضفت صفحة فيها نتايج القياسات.',
      minutesAgo: 270,
    },
    {
      id: 'msg-khaled-3',
      senderId: 'user-khaled',
      senderName: 'Dr. Khaled Mansour',
      senderColor: '#38BDF8',
      fromMe: false,
      body: 'ممتاز. ابعتلي نسخة الـ PDF النهائية قبل اجتماع يوم الأحد الساعة 11 صباحاً لو سمحت.',
      minutesAgo: 45,
    },
  ]);

  const releaseOpsMessages = buildMessages('acc-work', 'chat-release-ops', [
    {
      id: 'msg-ops-1',
      senderId: 'user-nadia',
      senderName: 'Nadia Farouk',
      senderColor: '#A78BFA',
      fromMe: false,
      body: 'The delivery van is booked for Wednesday, 9 in the morning',
      minutesAgo: 165,
    },
    {
      id: 'msg-ops-2',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#F59E0B',
      fromMe: true,
      body: 'Good. I sent the driver the new address',
      replyToMessageId: 'msg-ops-1',
      reactions: [
        {
          emoji: '✅',
          senderId: 'user-nadia',
          senderName: 'Nadia Farouk',
          fromMe: false,
          updatedAt: isoMinutesAgo(150),
        },
      ],
      minutesAgo: 155,
    },
    {
      id: 'msg-ops-3',
      senderId: 'user-rami',
      senderName: 'Rami Adel',
      senderColor: '#34D399',
      fromMe: false,
      body: 'All 40 boxes are packed and counted, they are next to the back door',
      minutesAgo: 98,
    },
  ]);

  const hanaMessages = buildMessages('acc-work', 'chat-hana', [
    {
      id: 'msg-hana-1',
      senderId: 'user-hana',
      senderName: 'Hana El-Sayed',
      senderColor: '#F472B6',
      fromMe: false,
      kind: 'image',
      body: 'Got us coffee before the meeting, come down when you are ready',
      media: {
        mediaId: 'media-hana-coffee',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'coffee-brew.svg',
        caption: 'Got us coffee before the meeting',
        sizeBytes: 34_890,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/coffee-brew.svg',
        fullUrl: '/mock-media/coffee-brew.svg',
      },
      minutesAgo: 175,
    },
    {
      id: 'msg-hana-2',
      senderId: 'user-hana',
      senderName: 'Hana El-Sayed',
      senderColor: '#F472B6',
      fromMe: false,
      kind: 'voice',
      body: '',
      voiceNote: {
        mediaId: 'voice-hana-1',
        url: 'mock://voice/hana-retro.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs: 24_000,
        waveform: makeWaveform(23, 32),
        listened: true,
      },
      minutesAgo: 140,
    },
    {
      id: 'msg-hana-3',
      senderId: 'me',
      senderName: 'Karim Adel',
      senderColor: '#F59E0B',
      fromMe: true,
      body: 'Thanks Hana, that was clear. I will call the printer about it',
      replyToMessageId: 'msg-hana-2',
      minutesAgo: 118,
    },
  ]);

  const vendorMessages = buildMessages('acc-work', 'chat-vendor', [
    {
      id: 'msg-vendor-1',
      senderId: 'user-vendor',
      senderName: 'Paper Supplier',
      senderColor: '#78716C',
      fromMe: false,
      body: 'Your order #99142 has been paid. Thank you for buying from us.',
      minutesAgo: 7_200,
    },
  ]);

  const workChats: Record<ChatId, ChatDetails> = {
    'chat-design-guild': createChatDetails({
      id: 'chat-design-guild',
      accountId: 'acc-work',
      title: 'Coffee Bag Design',
      subtitle: 'Karim, Layla, Tarek',
      description: 'New bags for the spring roast.',
      isGroup: true,
      avatarColor: '#D97706',
      unreadCount: 2,
      isPinned: true,
      participants: [
        meWork,
        { id: 'user-layla', displayName: 'Layla Mansour', phoneNumber: '+20 100 000 0047', avatarColor: '#F59E0B', role: 'admin' },
        { id: 'user-tarek', displayName: 'Tarek Zaki', phoneNumber: '+20 100 000 0048', avatarColor: '#34D399', role: 'member' },
      ],
      messages: designGuildMessages,
      createdAt: isoMinutesAgo(60_000),
    }),
    'chat-khaled': createChatDetails({
      id: 'chat-khaled',
      accountId: 'acc-work',
      title: 'Dr. Khaled Mansour',
      subtitle: 'Last seen 30m ago',
      description: 'Mechanical engineering department',
      phoneNumber: '+20 100 000 0007',
      isGroup: false,
      avatarColor: '#0284C7',
      unreadCount: 1,
      isPinned: false,
      lastSeenAt: isoMinutesAgo(30),
      participants: [
        meWork,
        {
          id: 'user-khaled',
          displayName: 'Dr. Khaled Mansour',
          phoneNumber: '+20 100 000 0007',
          avatarColor: '#38BDF8',
          role: 'member',
        },
      ],
      messages: khaledMessages,
      createdAt: isoMinutesAgo(45_000),
    }),
    'chat-release-ops': createChatDetails({
      id: 'chat-release-ops',
      accountId: 'acc-work',
      title: 'Deliveries',
      subtitle: 'Karim, Nadia, Rami',
      description: 'Who brings what, and when.',
      isGroup: true,
      avatarColor: '#7C3AED',
      unreadCount: 0,
      isPinned: false,
      participants: [
        meWork,
        { id: 'user-nadia', displayName: 'Nadia Farouk', phoneNumber: '+20 100 000 0049', avatarColor: '#A78BFA', role: 'admin' },
        { id: 'user-rami', displayName: 'Rami Adel', phoneNumber: '+20 100 000 0050', avatarColor: '#34D399', role: 'member' },
      ],
      messages: releaseOpsMessages,
      createdAt: isoMinutesAgo(32_000),
    }),
    'chat-hana': createChatDetails({
      id: 'chat-hana',
      accountId: 'acc-work',
      title: 'Hana El-Sayed',
      subtitle: 'Online',
      description: 'Only calls after 10, please',
      phoneNumber: '+20 100 000 0008',
      isGroup: false,
      avatarColor: '#DB2777',
      unreadCount: 0,
      isPinned: false,
      presence: 'online',
      participants: [
        meWork,
        {
          id: 'user-hana',
          displayName: 'Hana El-Sayed',
          phoneNumber: '+20 100 000 0008',
          avatarColor: '#F472B6',
          role: 'member',
        },
      ],
      messages: hanaMessages,
      createdAt: isoMinutesAgo(28_000),
    }),
    'chat-vendor': createChatDetails({
      id: 'chat-vendor',
      accountId: 'acc-work',
      title: 'Paper Supplier',
      subtitle: 'Archived conversation',
      description: 'Orders and invoices.',
      isGroup: false,
      avatarColor: '#78716C',
      unreadCount: 0,
      isPinned: false,
      isArchived: true,
      participants: [
        meWork,
        { id: 'user-vendor', displayName: 'Paper Supplier', phoneNumber: '+20 100 000 0051', avatarColor: '#78716C', role: 'member' },
      ],
      messages: vendorMessages,
      createdAt: isoMinutesAgo(90_000),
    }),
  };

  const workMessagesByChat: Record<ChatId, MessageRecord[]> = {
    'chat-design-guild': designGuildMessages,
    'chat-khaled': khaledMessages,
    'chat-release-ops': releaseOpsMessages,
    'chat-hana': hanaMessages,
    'chat-vendor': vendorMessages,
  };

  const workTotalMessages = Object.values(workMessagesByChat).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const workTotalMedia = Object.values(workMessagesByChat).reduce(
    (sum, list) => sum + list.filter((m) => Boolean(m.media || m.voiceNote)).length,
    0,
  );

  const workBackups: BackupInfo[] = [
    {
      id: 'bkp-work-001',
      accountId: 'acc-work',
      accountName: 'Work',
      filePath: '~/Lanner/backups/work-2026-12-18.lannerbak.enc',
      sizeBytes: 9_840_120,
      messageCount: workTotalMessages,
      mediaCount: workTotalMedia,
      chatCount: Object.keys(workChats).length,
      encrypted: true,
      includesMedia: true,
      sha256: 'c7f19283a04be61d348f9a1c72e450b6d18a93f04c612e85ab9401d2e7365f09',
      createdAt: '2026-12-18T19:30:00Z',
    },
  ];

  const personalUnreadTotal = Object.values(personalChats)
    .filter((c) => !c.isArchived)
    .reduce((sum, c) => sum + c.unreadCount, 0);

  const workUnreadTotal = Object.values(workChats)
    .filter((c) => !c.isArchived)
    .reduce((sum, c) => sum + c.unreadCount, 0);

  const personalAccount: AccountSummary = {
    id: 'acc-personal',
    label: 'Personal',
    displayName: 'Karim Adel',
    phoneNumber: '+20 100 000 0000',
    accentColor: '#10B981',
    avatarColor: '#162922',
    connectionState: 'connected',
    unreadTotal: personalUnreadTotal,
    lastSyncedAt: isoMinutesAgo(1),
  };

  const workAccount: AccountSummary = {
    id: 'acc-work',
    label: 'Work',
    displayName: 'Karim Adel',
    phoneNumber: '+20 100 000 0006',
    accentColor: '#D4A359',
    avatarColor: '#2B2214',
    connectionState: 'connected',
    unreadTotal: workUnreadTotal,
    lastSyncedAt: isoMinutesAgo(2),
  };

  const availableUpdate: UpdateInfo = {
    version: '0.2.0-canary.4',
    channel: 'canary',
    tag: 'v0.2.0-canary.4',
    publishedAt: '2026-12-20T12:00:00Z',
    minUpdaterVersion: '0.1.0',
    notesMarkdown: [
      '### New in 0.2.0-canary.4',
      '- **Search** is faster, in Arabic and in English.',
      '- **Long chats** scroll smoothly, also with many photos.',
      '- **Backups** can be locked with a password.',
      '- **Updates** are checked before they are installed.',
    ].join('\n'),
    assetFile: 'Lanner-0.2.0-canary.4-linux-amd64.AppImage',
    assetSizeBytes: 15_728_640,
    assetSha256:
      'a3f84d91e205b7c64d89e1f03b7a2c65e9140d8f2a6c7b1e39f40a2d8c5e17b4',
    signatureKeyId: 'lanner-ed25519-2026',
    signatureAlgorithm: 'Ed25519',
    signatureVerified: true,
    assets: [
      {
        file: 'Lanner-0.2.0-canary.4-windows-amd64-setup.exe',
        os: 'windows',
        arch: 'amd64',
        kind: 'nsis',
        sizeBytes: 14_924_800,
        sha256:
          '5e9c1b28f073a4d62e819c4b07f3a1d28e54c6b90a1f73d28e4c9a05b6f12d38',
      },
      {
        file: 'Lanner-0.2.0-canary.4-macos-arm64.dmg',
        os: 'macos',
        arch: 'arm64',
        kind: 'dmg',
        sizeBytes: 16_384_000,
        sha256:
          '91a4f7c2d08e3b561a94e2c7f803d5b61a2e4c9f708b3d51a6e9c2f4b807d31e',
      },
      {
        file: 'Lanner-0.2.0-canary.4-linux-amd64.AppImage',
        os: 'linux',
        arch: 'amd64',
        kind: 'appimage',
        sizeBytes: 15_728_640,
        sha256:
          'a3f84d91e205b7c64d89e1f03b7a2c65e9140d8f2a6c7b1e39f40a2d8c5e17b4',
      },
      {
        file: 'Lanner-0.2.0-canary.4-linux-amd64.deb',
        os: 'linux',
        arch: 'amd64',
        kind: 'deb',
        sizeBytes: 14_112_768,
        sha256:
          '7c2e8a4f1b90d635e28f4a7c1b90d635e28f4a7c1b90d635e28f4a7c1b90d635',
      },
    ],
  };

  return {
    appVersion: '0.2.0-canary.3',
    channel: 'canary',
    accountOrder: ['acc-personal', 'acc-work'],
    accountsById: {
      'acc-personal': {
        account: personalAccount,
        chats: personalChats,
        messagesByChat: personalMessagesByChat,
        contacts: PERSONAL_CONTACTS,
        statuses: personalStatuses(),
        channels: personalChannels(),
        backups: personalBackups,
      },
      'acc-work': {
        account: workAccount,
        chats: workChats,
        messagesByChat: workMessagesByChat,
        contacts: WORK_CONTACTS,
        statuses: [],
        channels: [],
        backups: workBackups,
      },
    },
    availableUpdate,
  };
}
