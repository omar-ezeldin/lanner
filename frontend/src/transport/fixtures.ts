import { detectTextDirection } from '@/lib/bidi';
import type {
  AccountId,
  AccountSummary,
  BackupInfo,
  ChatDetails,
  ChatId,
  ChatParticipant,
  MediaAttachment,
  MessageKind,
  MessageRecord,
  MessageStatus,
  PollData,
  Reaction,
  UpdateInfo,
  VoiceNote,
} from './types';

export interface AccountFixtureStore {
  account: AccountSummary;
  chats: Record<ChatId, ChatDetails>;
  messagesByChat: Record<ChatId, MessageRecord[]>;
  backups: BackupInfo[];
}

export interface InitialFixtureState {
  appVersion: string;
  channel: 'stable' | 'canary';
  accountsById: Record<AccountId, AccountFixtureStore>;
  accountOrder: AccountId[];
  availableUpdate: UpdateInfo;
}

const BASE_EPOCH = Date.parse('2026-12-20T15:30:00Z');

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
  isStarred?: boolean;
  editedAt?: string;
  deleted?: boolean;
  deletedScope?: 'me' | 'everyone';
  minutesAgo: number;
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
  unreadCount: number;
  isPinned: boolean;
  isArchived?: boolean;
  mutedUntil?: string | null;
  presence?: 'online' | 'typing' | 'recording' | 'offline';
  lastSeenAt?: string;
  participants: ChatParticipant[];
  messages: MessageRecord[];
  createdAt: string;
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
    starredCount,
    mediaCount,
    createdAt: params.createdAt,
  };
}

function createAkramThread(): MessageSeed[] {
  const akram = {
    senderId: 'user-akram',
    senderName: 'Akram Sherif',
    senderColor: '#34D399',
    fromMe: false,
  };
  const me = {
    senderId: 'me',
    senderName: 'Omar Ezzeldin',
    senderColor: '#10B981',
    fromMe: true,
  };

  const pairs: Array<Omit<MessageSeed, 'id' | 'minutesAgo'>> = [
    {
      ...akram,
      body: 'Omar, I just checked the early Lanner prototype — the warm obsidian background feels so calm compared to stock clients.',
    },
    {
      ...me,
      body: 'Right? Replacing pure black with #111110 and 1px hairlines makes reading long threads way easier on the eyes.',
    },
    {
      ...akram,
      body: 'والله فكرة الـ Warm Alabaster كمان جميلة جداً الصبح في الإضاءة العالية.',
    },
    {
      ...me,
      body: 'بالظبط! عايزين الثيمين يبقوا بنفس الجودة — مفيش ثيم يبان إنه متكروت.',
    },
    {
      ...akram,
      body: 'How are you handling Arabic + English mixed threads? Most desktop chat apps mess up alignment.',
    },
    {
      ...me,
      body: 'Per-message Unicode strong-character detection. Every bubble sets its own dir and lang="ar" automatically.',
      isStarred: true,
    },
    {
      ...akram,
      body: 'حتى لو الرسالة بدأت بـ emoji أو لينك أو @mention؟',
    },
    {
      ...me,
      body: 'أيوه، بنعدي الـ URLs والـ mentions والرموز لحد أول حرف قوي عشان الاتجاه يطلع صح 100%.',
      reactions: [
        {
          emoji: '🔥',
          senderId: 'user-akram',
          senderName: 'Akram Sherif',
          fromMe: false,
          updatedAt: isoMinutesAgo(640),
        },
      ],
    },
    {
      ...akram,
      body: 'Smart. And what about the Go backend in Phase 2? Still going with whatsmeow + SQLite WAL?',
    },
    {
      ...me,
      body: 'Yep — one isolated directory per account: whatsmeow.db, messages.db with FTS5, and local media cache.',
    },
    {
      ...akram,
      body: 'Keeping Personal and Work completely isolated on disk is huge. Zero accidental cross-account leaks.',
    },
    {
      ...me,
      body: 'Even backups run per account via atomic SQLite VACUUM INTO + optional AES-256-GCM passphrase encryption.',
    },
    {
      ...akram,
      body: 'يا سلام! يعني أقدر آخد نسخة احتياطية لحساب الشغل لوحده وأفتحها في أي وقت؟',
    },
    {
      ...me,
      body: 'بالظبط، ومعاها كمان export لأي محادثة كـ JSON أو standalone HTML ملف واحد بيتفتح في أي متصفح.',
    },
    {
      ...akram,
      body: 'Wait — did you draw the architecture diagram yet? Send it over if you have it handy.',
    },
    {
      ...me,
      kind: 'image',
      body: 'Here is the 3-layer boundary spec — React never touches SQLite or whatsmeow directly.',
      media: {
        mediaId: 'media-akram-arch',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'lanner-architecture.svg',
        caption: 'Lanner strict Transport boundary — Phase 1 to Phase 3',
        sizeBytes: 42_680,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/lanner-architecture.svg',
        fullUrl: '/mock-media/lanner-architecture.svg',
      },
      reactions: [
        {
          emoji: '👌',
          senderId: 'user-akram',
          senderName: 'Akram Sherif',
          fromMe: false,
          updatedAt: isoMinutesAgo(560),
        },
        {
          emoji: '✨',
          senderId: 'me',
          senderName: 'Omar Ezzeldin',
          fromMe: true,
          updatedAt: isoMinutesAgo(558),
        },
      ],
      isStarred: true,
    },
    {
      ...akram,
      body: 'That diagram is super crisp. Having MockEngine implement the exact same Transport interface means UI tests stay deterministic.',
      replyToMessageId: 'msg-akram-16',
    },
    {
      ...me,
      body: 'Exactly — and in Phase 2 we swap in HttpWsTransport without touching a single React component.',
    },
    {
      ...akram,
      body: 'طب والأنيميشن؟ سمعتك بتتكلم عن Motion Inspector بسرعة 0.25x.',
    },
    {
      ...me,
      body: 'أيوه! عملنا 4 springs مركزيين في springs.ts ومعاهم slow-mo scaler يحافظ على نفس الـ damping ratio بالظبط.',
    },
    {
      ...akram,
      body: 'Scaling stiffness by 1/s² and damping by 1/s — nice physics detail.',
    },
    {
      ...me,
      body: 'Every shared-element layoutId is also documented in docs/motion.md so nothing collides.',
    },
    {
      ...akram,
      body: 'By the way, how fast is the timeline when a thread hits hundreds of messages?',
    },
    {
      ...me,
      body: 'Using @tanstack/react-virtual with dynamic height measurement so even 5,000 messages scroll at 60fps.',
    },
    {
      ...akram,
      body: 'ممتاز. جربت تعمل keyboard shortcuts زي ⌘K للبحث والتبديل السريع بين المحادثات؟',
    },
    {
      ...me,
      body: 'آه، Command Palette فيه بحث فوري جوا الحساب الحالي + أوامر سريعة زي تبديل الثيم أو فتح النسخ الاحتياطي.',
    },
    {
      ...akram,
      kind: 'voice',
      body: '',
      voiceNote: {
        mediaId: 'voice-akram-1',
        url: 'mock://voice/akram-feedback-1.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs: 28_400,
        waveform: makeWaveform(3, 32),
        listened: true,
      },
    },
    {
      ...me,
      body: 'Just listened — totally agree on keeping the voice note scrubber interactive with 1x / 1.5x / 2x speed pills.',
      replyToMessageId: 'msg-akram-27',
    },
    {
      ...akram,
      body: 'Especially for long Arabic voice notes from family groups 😂 1.5x saves hours every week.',
    },
    {
      ...me,
      body: 'حرفياً! ده أهم feature في أي client واتساب محترم.',
    },
    {
      ...akram,
      body: 'Are we keeping tabular-nums on all timestamps and voice durations?',
    },
    {
      ...me,
      body: 'Always. No horizontal jitter while a voice note counter ticks from 00:08 to 00:09.',
    },
    {
      ...akram,
      body: 'Nice. What about desktop RAM usage once Wails v3 lands?',
    },
    {
      ...me,
      body: 'Tray Sleep! When you close the window, the WebView tears down completely while the Go daemon stays under 40 MB.',
      isStarred: true,
    },
    {
      ...akram,
      body: 'أقل من 40 ميجا رام في الخلفية؟ مقارنة بـ Electron ده فرق السما والأرض.',
    },
    {
      ...me,
      body: 'وكمان التحديثات هتكون موقعة بـ Ed25519 مع قناتين Stable و Canary يشتغلوا جنب بعض.',
    },
    {
      ...akram,
      body: 'Side-by-side Canary install without touching my Stable database is chef’s kiss.',
    },
    {
      ...me,
      body: 'Yep — com.lanner.canary gets its own AppData folder and tray icon.',
    },
    {
      ...akram,
      body: 'Check out the reference link I found on Windows per-user NSIS silent updates: https://nsis.sourceforge.io/Docs/',
    },
    {
      ...me,
      body: 'Bookmarked! Per-user %LOCALAPPDATA% install means zero UAC prompts during /S upgrades.',
    },
    {
      ...akram,
      body: 'عظيم جداً. طب خلينا نظبط شكل الـ desk setup للـ screenshot بتاعة README.',
    },
    {
      ...me,
      kind: 'image',
      body: 'Sharing the Warm Obsidian vs Warm Alabaster token comparison sheet too.',
      media: {
        mediaId: 'media-akram-tokens',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'design-tokens.svg',
        caption: 'Warm Obsidian & Alabaster tokens',
        sizeBytes: 46_110,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/design-tokens.svg',
        fullUrl: '/mock-media/design-tokens.svg',
      },
    },
    {
      ...akram,
      body: 'يا نهار أبيض على النضافة! الخطوط والتباين مريحين جداً.',
      reactions: [
        {
          emoji: '💚',
          senderId: 'me',
          senderName: 'Omar Ezzeldin',
          fromMe: true,
          updatedAt: isoMinutesAgo(240),
        },
      ],
    },
    {
      ...me,
      body: 'Still polishing the hover actions on bubbles so they never cause layout shift.',
    },
    {
      ...akram,
      body: 'Definitely animate only transform and opacity on bubble toolbars.',
    },
    {
      ...me,
      body: '100% — GPU-composited properties only, zero width/height animation.',
    },
    {
      ...akram,
      body: 'Have you tested right-to-left Arabic quotes inside an English reply bubble?',
    },
    {
      ...me,
      body: 'Yes! Both the quoted preview bar and the main bubble body run getBidiProps() independently.',
    },
    {
      ...akram,
      body: 'طب وجربت لو حد عدل رسالته؟ بيظهر label صغير edited؟',
    },
    {
      ...me,
      body: 'أيوه، والنسخة الجديدة بتتحدّث لحظياً وتظهر علامة edited جنب التوقيت — زي الرسالة دي بالظبط.',
      editedAt: isoMinutesAgo(155),
    },
    {
      ...akram,
      body: 'Smooth. What about deleting a message? Soft tombstone instead of jarring disappearance?',
    },
    {
      ...me,
      body: 'Soft tombstone with subtle italic muted styling so reply chains stay coherent.',
    },
    {
      ...akram,
      body: 'Good call. How is the multi-account rail looking on the far left?',
    },
    {
      ...me,
      body: 'Slim 60px rail with per-account accents: Botanical Jade #10B981 for Personal, Warm Ochre #D4A359 for Work.',
    },
    {
      ...akram,
      body: 'Switching accounts should immediately clear any open lightbox or cross-account search state, right?',
    },
    {
      ...me,
      body: 'Handled right inside switchAccount() in the Zustand store — clean isolation every time.',
    },
    {
      ...akram,
      body: 'Let’s test search across Arabic diacritics and mixed English terms too.',
    },
    {
      ...me,
      body: 'On it — MockEngine search handles case-insensitive English + Arabic substring matching with contextual snippets.',
    },
    {
      ...akram,
      kind: 'voice',
      body: '',
      voiceNote: {
        mediaId: 'voice-akram-2',
        url: 'mock://voice/akram-sprint-plan.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs: 41_200,
        waveform: makeWaveform(11, 32),
        listened: false,
      },
    },
    {
      ...me,
      body: 'سمعت الفويس نوت! تمام جداً، نخلص Milestone 2 النهاردة وندخل على الـ shell والـ components فوراً.',
      replyToMessageId: 'msg-akram-59',
    },
    {
      ...akram,
      body: 'متحمس أشوف الـ virtualization شغالة على المحادثة دي وهي فيها أكتر من 64 رسالة.',
    },
    {
      ...akram,
      body: 'Morning Omar — ready to review the Warm Obsidian workspace layout before we ship?',
    },
    {
      ...me,
      kind: 'image',
      body: 'Snapped the latest Warm Obsidian studio preview — crisp 1px hairlines and zero edge bleed.',
      media: {
        mediaId: 'media-akram-desk',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'obsidian-desk.svg',
        caption: 'Warm Obsidian studio preview',
        sizeBytes: 51_920,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/obsidian-desk.svg',
        fullUrl: '/mock-media/obsidian-desk.svg',
      },
      reactions: [
        {
          emoji: '🔥',
          senderId: 'user-akram',
          senderName: 'Akram Sherif',
          fromMe: false,
          updatedAt: isoMinutesAgo(34),
        },
      ],
    },
    {
      ...akram,
      body: 'يا نهار أبيض على النضافة! الخطوط والتباين مريحين جداً للعين، والـ Instrument Serif في الفواصل تحفة ✨',
      replyToMessageId: 'msg-akram-63',
    },
    {
      ...akram,
      kind: 'voice',
      body: '',
      voiceNote: {
        mediaId: 'voice-akram-3',
        url: 'mock://voice/akram-today-review.ogg',
        mimeType: 'audio/ogg; codecs=opus',
        durationMs: 34_600,
        waveform: makeWaveform(17, 32),
        listened: false,
      },
    },
    {
      ...me,
      body: 'سمعت الفويس نوت! ظبطنا سرعة التشغيل 1.5× وتوقيت الرسايل بالعربي — جربه كده.',
      replyToMessageId: 'msg-akram-65',
      isStarred: true,
    },
    {
      ...akram,
      body: 'Just tested both Warm Obsidian and Warm Alabaster — silky smooth. Ship it whenever you’re ready 🚀',
      reactions: [
        {
          emoji: '🚀',
          senderId: 'me',
          senderName: 'Omar Ezzeldin',
          fromMe: true,
          updatedAt: isoMinutesAgo(6),
        },
      ],
    },
    {
      ...me,
      body: 'تسلم يا أكرم! أول ما الـ tests كلها تعدي أخضر هبعتلك اللينك فوراً.',
      status: 'read',
    },
  ];

  // Place the last 7 messages on Today so the initial viewport opens cleanly
  // with an editorial Instrument Serif "Today" break, photo, quote, voice note, and Arabic+English rhythm.
  const todayOffsets = [46, 38, 29, 22, 14, 7, 3];
  const todayStartIdx = pairs.length - todayOffsets.length;

  return pairs.map((item, idx) => {
    const minutesAgo =
      idx >= todayStartIdx
        ? todayOffsets[idx - todayStartIdx]!
        : 1440 + (todayStartIdx - 1 - idx) * 14;
    return {
      ...item,
      id: `msg-akram-${idx + 1}`,
      minutesAgo,
    };
  });
}

export function createInitialFixtureState(): InitialFixtureState {
  const mePersonal: ChatParticipant = {
    id: 'me',
    displayName: 'Omar Ezzeldin',
    phoneNumber: '+20 100 000 0000',
    avatarColor: '#10B981',
    role: 'admin',
  };

  const akramParticipant: ChatParticipant = {
    id: 'user-akram',
    displayName: 'Akram Sherif',
    phoneNumber: '+20 100 412 8890',
    avatarColor: '#34D399',
    role: 'admin',
  };

  const saraParticipant: ChatParticipant = {
    id: 'user-sara',
    displayName: 'Sara Nabil',
    phoneNumber: '+20 109 331 4021',
    avatarColor: '#F59E0B',
    role: 'member',
  };

  const youssefParticipant: ChatParticipant = {
    id: 'user-youssef',
    displayName: 'Youssef Tariq',
    phoneNumber: '+20 112 774 5109',
    avatarColor: '#60A5FA',
    role: 'member',
  };

  const nourParticipant: ChatParticipant = {
    id: 'user-nour',
    displayName: 'Nour Hassan',
    phoneNumber: '+20 101 892 3340',
    avatarColor: '#F472B6',
    role: 'member',
  };

  // --- ACCOUNT 1: PERSONAL ---
  const akramMessages = buildMessages('acc-personal', 'chat-akram', createAkramThread());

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
      senderName: 'Omar Ezzeldin',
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
          senderName: 'Omar Ezzeldin',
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
      body: 'يا عمر متنساش تجيب معاك الكاميرا وأنت جاي بكرة 📸',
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
      id: 'msg-core-1',
      senderId: 'user-sara',
      senderName: 'Sara Nabil',
      senderColor: '#F59E0B',
      fromMe: false,
      kind: 'image',
      body: 'Updated the Warm Obsidian vs Warm Alabaster token comparison sheet.',
      media: {
        mediaId: 'media-core-tokens',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'design-tokens.svg',
        caption: 'Warm Obsidian & Warm Alabaster specimen',
        sizeBytes: 46_110,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/design-tokens.svg',
        fullUrl: '/mock-media/design-tokens.svg',
      },
      reactions: [
        {
          emoji: '🔥',
          senderId: 'user-akram',
          senderName: 'Akram Sherif',
          fromMe: false,
          updatedAt: isoMinutesAgo(190),
        },
      ],
      minutesAgo: 210,
    },
    {
      id: 'msg-core-2',
      senderId: 'me',
      senderName: 'Omar Ezzeldin',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Those hairlines and stone tones look super refined, Sara! Merging into index.css today.',
      replyToMessageId: 'msg-core-1',
      minutesAgo: 185,
    },
    {
      id: 'msg-core-3',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      kind: 'image',
      body: 'Verified the transport diagram aligns with our Phase 2 Go package layout.',
      media: {
        mediaId: 'media-core-arch',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'lanner-architecture.svg',
        caption: 'Go engine + Transport layer',
        sizeBytes: 42_680,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/lanner-architecture.svg',
        fullUrl: '/mock-media/lanner-architecture.svg',
      },
      minutesAgo: 130,
    },
    {
      id: 'msg-core-4',
      senderId: 'user-akram',
      senderName: 'Akram Sherif',
      senderColor: '#34D399',
      fromMe: false,
      kind: 'poll',
      body: 'Phase 2 priority after whatsmeow sync?',
      poll: {
        question: 'Phase 2 priority after whatsmeow sync?',
        multiSelect: true,
        totalVotes: 5,
        options: [
          {
            id: 'opt-core-1',
            label: 'FTS5 Arabic + English search indexing',
            voterIds: ['user-akram', 'me', 'user-sara'],
            votedByMe: true,
          },
          {
            id: 'opt-core-2',
            label: 'Encrypted local backups (VACUUM INTO + AES-256-GCM)',
            voterIds: ['user-youssef'],
            votedByMe: false,
          },
          {
            id: 'opt-core-3',
            label: 'Voice note Opus waveform extraction',
            voterIds: ['user-sara'],
            votedByMe: false,
          },
        ],
      },
      minutesAgo: 88,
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
      minutesAgo: 35,
    },
    {
      id: 'msg-core-6',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      body: 'Just pushed the golden JSON contract checklist. Ready for Phase 2 once Milestone 2 tests pass!',
      minutesAgo: 20,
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
      minutesAgo: 260,
    },
    {
      id: 'msg-nour-2',
      senderId: 'me',
      senderName: 'Omar Ezzeldin',
      senderColor: '#10B981',
      fromMe: true,
      body: 'أجمل بداية يوم! جربت الـ Yirgacheffe الأسبوع اللي فات وكان تحفة.',
      minutesAgo: 245,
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
      minutesAgo: 72,
    },
    {
      id: 'msg-nour-4',
      senderId: 'user-nour',
      senderName: 'Nour Hassan',
      senderColor: '#F472B6',
      fromMe: false,
      body: 'عمر، هنراجع الـ slides بتاعة الـ presentation الساعة 7 ولا نخليها 8؟',
      minutesAgo: 42,
    },
  ]);

  const cse131Messages = buildMessages('acc-personal', 'chat-cse131', [
    {
      id: 'msg-cse-1',
      senderId: 'user-karim',
      senderName: 'Karim Adel',
      senderColor: '#38BDF8',
      fromMe: false,
      body: 'Reminder: Lab 6 on smart pointers and RAII is due Thursday at 23:59.',
      minutesAgo: 420,
    },
    {
      id: 'msg-cse-2',
      senderId: 'user-mostafa',
      senderName: 'Mostafa Ali',
      senderColor: '#FB923C',
      fromMe: false,
      body: 'حد عنده مشكلة في Valgrind لما بنستخدم std::unique_ptr مع linked list؟',
      minutesAgo: 390,
    },
    {
      id: 'msg-cse-3',
      senderId: 'me',
      senderName: 'Omar Ezzeldin',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Watch out for deep recursion in the default destructor — iterate through next pointers in ~List() to avoid stack overflow. Reference: https://en.cppreference.com/w/cpp/memory/unique_ptr',
      reactions: [
        {
          emoji: '🙏',
          senderId: 'user-mostafa',
          senderName: 'Mostafa Ali',
          fromMe: false,
          updatedAt: isoMinutesAgo(365),
        },
      ],
      minutesAgo: 375,
    },
    {
      id: 'msg-cse-4',
      senderId: 'user-karim',
      senderName: 'Karim Adel',
      senderColor: '#38BDF8',
      fromMe: false,
      body: 'Good tip! Also compile with -Wall -Wextra -fsanitize=address before submitting.',
      minutesAgo: 340,
    },
  ]);

  const youssefMessages = buildMessages('acc-personal', 'chat-youssef', [
    {
      id: 'msg-yous-1',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      body: 'Are we testing the SQLite backup restore flow on both encrypted and unencrypted files?',
      minutesAgo: 290,
    },
    {
      id: 'msg-yous-2',
      senderId: 'me',
      senderName: 'Omar Ezzeldin',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Yes — both AES-256-GCM passphrase snapshots and raw VACUUM INTO archives.',
      editedAt: isoMinutesAgo(275),
      minutesAgo: 280,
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
      minutesAgo: 220,
    },
    {
      id: 'msg-yous-4',
      senderId: 'user-youssef',
      senderName: 'Youssef Tariq',
      senderColor: '#60A5FA',
      fromMe: false,
      body: 'Sent the wrong port in the previous message — use 127.0.0.1:47821 for the local daemon.',
      minutesAgo: 215,
    },
  ]);

  const savedNotesMessages = buildMessages('acc-personal', 'chat-saved', [
    {
      id: 'msg-saved-1',
      senderId: 'me',
      senderName: 'Omar Ezzeldin',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Architecture rule: React UI only imports from @/transport and @/store/useLannerStore — never MockEngine directly.',
      isStarred: true,
      minutesAgo: 620,
    },
    {
      id: 'msg-saved-2',
      senderId: 'me',
      senderName: 'Omar Ezzeldin',
      senderColor: '#10B981',
      fromMe: true,
      body: 'ملاحظة سريعة: اختبار اتجاه النصوص العربية والإنجليزية في البحث + الـ quotes + الرسائل الصوتية.',
      minutesAgo: 500,
    },
    {
      id: 'msg-saved-3',
      senderId: 'me',
      senderName: 'Omar Ezzeldin',
      senderColor: '#10B981',
      fromMe: true,
      body: 'Release spec reference: https://lanner.app/docs/release-and-updates',
      minutesAgo: 180,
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
      senderName: 'Omar Ezzeldin',
      senderColor: '#10B981',
      fromMe: true,
      body: 'شكراً جزيلاً!',
      minutesAgo: 4_310,
    },
  ]);

  const personalChats: Record<ChatId, ChatDetails> = {
    'chat-akram': createChatDetails({
      id: 'chat-akram',
      accountId: 'acc-personal',
      title: 'Akram Sherif',
      subtitle: 'Online',
      description: 'Systems & UI collaborator on Lanner.',
      phoneNumber: '+20 100 412 8890',
      isGroup: false,
      avatarColor: '#10B981',
      unreadCount: 0,
      isPinned: true,
      presence: 'online',
      participants: [mePersonal, akramParticipant],
      messages: akramMessages,
      createdAt: isoMinutesAgo(10_000),
    }),
    'chat-family': createChatDetails({
      id: 'chat-family',
      accountId: 'acc-personal',
      title: 'العائلة — Family',
      subtitle: 'ماما، بابا، سلمى، عمر',
      description: 'جروب العائلة — أخبار وتجمعات الجمعة.',
      isGroup: true,
      avatarColor: '#D97706',
      unreadCount: 3,
      isPinned: true,
      participants: [
        mePersonal,
        { id: 'user-mama', displayName: 'ماما', avatarColor: '#F472B6', role: 'admin' },
        { id: 'user-baba', displayName: 'بابا', avatarColor: '#60A5FA', role: 'admin' },
        { id: 'user-salma', displayName: 'سلمى', avatarColor: '#A78BFA', role: 'member' },
      ],
      messages: familyMessages,
      createdAt: isoMinutesAgo(80_000),
    }),
    'chat-saved': createChatDetails({
      id: 'chat-saved',
      accountId: 'acc-personal',
      title: 'Saved Notes',
      subtitle: 'Message yourself',
      description: 'Private scratchpad for snippets, links, and checklists.',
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
      accountId: 'acc-personal',
      title: 'Lanner Core Team',
      subtitle: 'Omar, Akram, Sara, Youssef',
      description: 'Core engineering, Warm Minimal design system, and Go daemon planning.',
      isGroup: true,
      avatarColor: '#0D9488',
      unreadCount: 2,
      isPinned: false,
      participants: [mePersonal, akramParticipant, saraParticipant, youssefParticipant],
      messages: coreTeamMessages,
      createdAt: isoMinutesAgo(25_000),
    }),
    'chat-nour': createChatDetails({
      id: 'chat-nour',
      accountId: 'acc-personal',
      title: 'Nour Hassan',
      subtitle: 'Last seen recently',
      description: 'Coffee enthusiast & project partner.',
      phoneNumber: '+20 101 892 3340',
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
      subtitle: 'C++ pointers, labs & office hours',
      description: 'Course discussion for CSE 131 — Data Structures & C++.',
      isGroup: true,
      avatarColor: '#3B82F6',
      unreadCount: 0,
      isPinned: false,
      mutedUntil: '2026-12-31T23:59:59Z',
      participants: [
        mePersonal,
        { id: 'user-karim', displayName: 'Karim Adel', avatarColor: '#38BDF8', role: 'admin' },
        { id: 'user-mostafa', displayName: 'Mostafa Ali', avatarColor: '#FB923C', role: 'member' },
      ],
      messages: cse131Messages,
      createdAt: isoMinutesAgo(40_000),
    }),
    'chat-youssef': createChatDetails({
      id: 'chat-youssef',
      accountId: 'acc-personal',
      title: 'Youssef Tariq',
      subtitle: 'Last seen 1h ago',
      description: 'Backend & storage systems engineer.',
      phoneNumber: '+20 112 774 5109',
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
      description: 'Completed courier notification thread.',
      phoneNumber: '+20 120 555 0192',
      isGroup: false,
      avatarColor: '#78716C',
      unreadCount: 0,
      isPinned: false,
      isArchived: true,
      participants: [
        mePersonal,
        { id: 'user-courier', displayName: 'Old Delivery', avatarColor: '#78716C', role: 'member' },
      ],
      messages: deliveryMessages,
      createdAt: isoMinutesAgo(15_000),
    }),
  };

  const personalMessagesByChat: Record<ChatId, MessageRecord[]> = {
    'chat-akram': akramMessages,
    'chat-family': familyMessages,
    'chat-saved': savedNotesMessages,
    'chat-lanner-core': coreTeamMessages,
    'chat-nour': nourMessages,
    'chat-cse131': cse131Messages,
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
    displayName: 'Omar — Engineering',
    phoneNumber: '+20 102 884 1920',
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
      body: 'Shared the finalized Warm Obsidian & Warm Alabaster token matrix for sign-off.',
      media: {
        mediaId: 'media-guild-tokens',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'design-tokens.svg',
        caption: 'Dual-theme Warm Minimal tokens',
        sizeBytes: 46_110,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/design-tokens.svg',
        fullUrl: '/mock-media/design-tokens.svg',
      },
      minutesAgo: 220,
    },
    {
      id: 'msg-guild-2',
      senderId: 'me',
      senderName: 'Omar — Engineering',
      senderColor: '#F59E0B',
      fromMe: true,
      body: 'Contrast ratios pass AA+ across every primary and secondary surface in both themes.',
      minutesAgo: 190,
    },
    {
      id: 'msg-guild-3',
      senderId: 'user-tarek',
      senderName: 'Tarek Zaki',
      senderColor: '#34D399',
      fromMe: false,
      kind: 'image',
      body: 'Mocked up the obsidian desktop canvas under warm studio light for the marketing hero.',
      media: {
        mediaId: 'media-guild-desk',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'obsidian-desk.svg',
        caption: 'Obsidian studio desk hero',
        sizeBytes: 51_920,
        width: 1200,
        height: 800,
        thumbUrl: '/mock-media/obsidian-desk.svg',
        fullUrl: '/mock-media/obsidian-desk.svg',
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
      body: 'Default sidebar width on 1440px displays?',
      poll: {
        question: 'Default sidebar width on 1440px displays?',
        multiSelect: false,
        totalVotes: 3,
        options: [
          {
            id: 'opt-guild-1',
            label: '312px — balanced scannability',
            voterIds: ['user-layla', 'user-tarek'],
            votedByMe: false,
          },
          {
            id: 'opt-guild-2',
            label: '340px — extra room for Arabic previews',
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
      body: 'Let’s lock the spring presets in docs/motion.md before Thursday’s design review.',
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
      body: 'السلام عليكم يا عمر، اطلعت على تقرير الـ Architecture — التنظيم ممتاز جداً.',
      minutesAgo: 310,
    },
    {
      id: 'msg-khaled-2',
      senderId: 'me',
      senderName: 'Omar — Engineering',
      senderColor: '#F59E0B',
      fromMe: true,
      body: 'وعليكم السلام يا دكتور، شكراً لحضرتك! ضفت قسم منفصل للـ SQLite WAL benchmarks والـ FTS5 Arabic tokenization.',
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
      body: 'Canary tag v0.2.0-canary.4 built cleanly across Windows NSIS (amd64), macOS DMG/tar.gz (arm64/amd64), and Linux AppImage.',
      minutesAgo: 165,
    },
    {
      id: 'msg-ops-2',
      senderId: 'me',
      senderName: 'Omar — Engineering',
      senderColor: '#F59E0B',
      fromMe: true,
      body: 'Confirmed Ed25519 manifest.json.sig verifies against the embedded public key (kid: lanner-ed25519-2026).',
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
      body: 'Zero-UAC silent NSIS upgrade tested on Windows 11 — relaunched in 1.8s with WAL truncated cleanly.',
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
      body: 'Grabbed coffee before the sprint retro — ready whenever you are.',
      media: {
        mediaId: 'media-hana-coffee',
        kind: 'image',
        mimeType: 'image/svg+xml',
        fileName: 'coffee-brew.svg',
        caption: 'Pre-retro pour-over',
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
      senderName: 'Omar — Engineering',
      senderColor: '#F59E0B',
      fromMe: true,
      body: 'Great summary, Hana! Added the export HTML formatting tweak to our checklist.',
      replyToMessageId: 'msg-hana-2',
      minutesAgo: 118,
    },
  ]);

  const vendorMessages = buildMessages('acc-work', 'chat-vendor', [
    {
      id: 'msg-vendor-1',
      senderId: 'user-vendor',
      senderName: 'Vendor Support',
      senderColor: '#78716C',
      fromMe: false,
      body: 'Ticket #99142 has been closed. Let us know if you need another code-signing certificate invoice.',
      minutesAgo: 7_200,
    },
  ]);

  const workChats: Record<ChatId, ChatDetails> = {
    'chat-design-guild': createChatDetails({
      id: 'chat-design-guild',
      accountId: 'acc-work',
      title: 'Design Systems Guild',
      subtitle: 'Omar, Layla, Tarek',
      description: 'Warm Minimal token governance, motion curves, and accessibility audits.',
      isGroup: true,
      avatarColor: '#D97706',
      unreadCount: 2,
      isPinned: true,
      participants: [
        meWork,
        { id: 'user-layla', displayName: 'Layla Mansour', avatarColor: '#F59E0B', role: 'admin' },
        { id: 'user-tarek', displayName: 'Tarek Zaki', avatarColor: '#34D399', role: 'member' },
      ],
      messages: designGuildMessages,
      createdAt: isoMinutesAgo(60_000),
    }),
    'chat-khaled': createChatDetails({
      id: 'chat-khaled',
      accountId: 'acc-work',
      title: 'Dr. Khaled Mansour',
      subtitle: 'Last seen 30m ago',
      description: 'Faculty advisor — systems & database research.',
      phoneNumber: '+20 100 778 2145',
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
          phoneNumber: '+20 100 778 2145',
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
      title: 'Release Ops — Canary',
      subtitle: 'NSIS, DMG, AppImage & Ed25519',
      description: 'Signed release verification and Canary channel rollouts.',
      isGroup: true,
      avatarColor: '#7C3AED',
      unreadCount: 0,
      isPinned: false,
      participants: [
        meWork,
        { id: 'user-nadia', displayName: 'Nadia Farouk', avatarColor: '#A78BFA', role: 'admin' },
        { id: 'user-rami', displayName: 'Rami Adel', avatarColor: '#34D399', role: 'member' },
      ],
      messages: releaseOpsMessages,
      createdAt: isoMinutesAgo(32_000),
    }),
    'chat-hana': createChatDetails({
      id: 'chat-hana',
      accountId: 'acc-work',
      title: 'Hana El-Sayed',
      subtitle: 'Online',
      description: 'Product engineering & QA lead.',
      phoneNumber: '+20 106 540 1982',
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
          phoneNumber: '+20 106 540 1982',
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
      title: 'Vendor Support',
      subtitle: 'Archived conversation',
      description: 'Code-signing & billing support channel.',
      isGroup: false,
      avatarColor: '#78716C',
      unreadCount: 0,
      isPinned: false,
      isArchived: true,
      participants: [
        meWork,
        { id: 'user-vendor', displayName: 'Vendor Support', avatarColor: '#78716C', role: 'member' },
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
    displayName: 'Omar Ezzeldin',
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
    displayName: 'Omar — Engineering',
    phoneNumber: '+20 102 884 1920',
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
      '### Highlights in v0.2.0-canary.4',
      '- **Arabic & English FTS5 tokenizer:** Faster prefix search across mixed RTL/LTR threads.',
      '- **Zero-jank virtualized timelines:** Tuned dynamic row estimation for media & voice notes.',
      '- **Encrypted local backups:** Atomic SQLite `VACUUM INTO` + AES-256-GCM verification pass.',
      '- **Signed updater preview:** Full SHA-256 + Ed25519 manifest integrity checks across Windows NSIS, macOS DMG, and Linux AppImage.',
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
        backups: personalBackups,
      },
      'acc-work': {
        account: workAccount,
        chats: workChats,
        messagesByChat: workMessagesByChat,
        backups: workBackups,
      },
    },
    availableUpdate,
  };
}
