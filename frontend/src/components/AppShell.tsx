import { Gauge } from 'lucide-react';
import { FaceCard } from '@/components/modals/FaceCard';
import { StartWords } from '@/components/ui/StartBar';
import { AnimatePresence } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { QuickSearch } from '@/components/command/QuickSearch';
import { LannerMark } from '@/components/LannerMark';
import { BottomBar, PINNED_HEIGHT } from '@/components/chat/Bars';
import { CallWindow } from '@/components/call/CallWindow';
import { PLAYER_HEIGHT, VoicePlayer, VoiceSound, useVoicePlayerShown } from '@/components/chat/VoicePlayer';
import { Header, HEADER_HEIGHT } from '@/components/chat/Header';
import { Timeline } from '@/components/chat/Timeline';
import { Composer } from '@/components/composer/Composer';
import { Details } from '@/components/drawer/Details';
import { Ask } from '@/components/modals/Ask';
import { Backups } from '@/components/modals/Backups';
import { groupsCommunities, listRows } from '@/lib/communities';
import { LinkWindow, Welcome } from '@/components/link/LinkPhone';
import { MessageInfo } from '@/components/modals/MessageInfo';
import { StickerCard } from '@/components/modals/StickerCard';
import { Reacted } from '@/components/modals/Reacted';
import { PdfViewer } from '@/components/modals/PdfViewer';
import { PhotoViewer } from '@/components/modals/PhotoViewer';
import { SendAgain } from '@/components/modals/SendAgain';
import { UpdateReady } from '@/components/notice/UpdateReady';
import { Updates } from '@/components/modals/Updates';
import { ChannelView } from '@/components/channels/ChannelView';
import { JoinGroup } from '@/components/groups/JoinGroup';
import { NewStatus } from '@/components/status/NewStatus';
import { StatusViewer } from '@/components/status/StatusViewer';
import { STATUS_CHAT } from '@/transport';
import { Rail, type ListPage } from '@/components/rail/Rail';
import { ListEdge } from '@/components/sidebar/ListEdge';
import { Sidebar } from '@/components/sidebar/Sidebar';
import { NoticeBar } from '@/components/ui/Notice';
import { cn } from '@/lib/cn';
import { listWidthCss, savedListWidth } from '@/lib/listWidth';
import { focusLastMessage, focusMessageBox, isTypingTarget } from '@/lib/focus';
import { normalizeSearchText } from '@/lib/format';
import { QUICK_SEARCH_KEYS } from '@/lib/platform';
import { Pop } from '@/motion/Pop';
import { SLOW_MO_FACTOR } from '@/motion/springs';
import { usePaneShift } from '@/motion/usePaneShift';
import { useFileDrop } from '@/lib/useFileDrop';
import { chatOf, isLooking, useLannerStore } from '@/store/useLannerStore';

const EMPTY: never[] = [];

const narrow = () => window.innerWidth <= 760;

/** A quoted or found message that can't be reached. */
const NOT_HERE = 'That message isn’t here, or it’s too far back';

export function AppShell() {
  const initialized = useLannerStore((s) => s.initialized);
  const opening = useLannerStore((s) => s.starting !== null);
  const startError = useLannerStore((s) => s.startError);
  const accountCount = useLannerStore((s) => s.accounts.length);
  // Stays until "Linked" could be read
  const linkDone = useLannerStore((s) => s.link.phase === 'done');
  const [first, setFirst] = useState(false);
  if (initialized && accountCount === 0 && !first) setFirst(true);
  if (first && accountCount > 0 && !linkDone) setFirst(false);
  const nobody = first;
  // The open chat only: a change in another one must not render the messages
  const chat = useLannerStore((s) =>
    s.activeChatId
      ? (s.chats.find((c) => c.id === s.activeChatId) ?? s.chatDetailsById[s.activeChatId] ?? null)
      : null,
  );
  const details = useLannerStore((s) => (s.activeChatId ? s.chatDetailsById[s.activeChatId] : undefined));
  const loading = useLannerStore((s) =>
    s.activeChatId ? s.messagesByChat[s.activeChatId] === undefined : false,
  );
  const messages = useLannerStore((s) =>
    s.activeChatId ? (s.messagesByChat[s.activeChatId] ?? EMPTY) : EMPTY,
  );
  const pinned = messages.find((m) => m.isPinned && !m.deleted);
  const selecting = useLannerStore((s) => s.selected !== null);
  const detailsOpen = useLannerStore((s) => s.rightDrawer !== null);
  const listHidden = useLannerStore((s) => s.listHidden);
  const theme = useLannerStore((s) => s.theme);
  const slowMo = useLannerStore((s) => s.slowMo);
  const selectChat = useLannerStore((s) => s.selectChat);

  const [page, showPage] = useState<ListPage>('chats');
  const channelOpen = useLannerStore((s) => s.openChannel !== null);
  // A channel lies over the chat only while its page is open, or when a link led to it
  const setPage = useCallback((next: ListPage) => {
    if (next !== 'channels') useLannerStore.getState().setOpenChannel(null);
    showPage(next);
  }, []);
  // A page belongs to one account: the other one's name or people must not stay in it
  const account = useLannerStore((s) => s.activeAccountId);
  const wasAccount = useRef(account);
  useEffect(() => {
    if (wasAccount.current && wasAccount.current !== account) setPage('chats');
    wasAccount.current = account;
  }, [account, setPage]);
  /** Narrow windows show one thing at a time */
  const [chatInFront, setChatInFront] = useState(false);
  useEffect(() => {
    if (channelOpen) setChatInFront(true);
  }, [channelOpen]);
  // What comes in while the chat can't be seen isn't read
  const called = useLannerStore((s) => s.chatCalled);
  const watching = useLannerStore((s) => s.watching !== null);
  useEffect(() => {
    if (called) setChatInFront(true);
  }, [called]);
  useEffect(() => {
    const narrow = window.matchMedia?.('(max-width: 760px)');
    const look = () => {
      const s = useLannerStore.getState();
      const covered = channelOpen || watching || (Boolean(narrow?.matches) && (!chatInFront || detailsOpen));
      if (covered === s.chatCovered) return;
      useLannerStore.setState({ chatCovered: covered });
      if (covered || !isLooking()) return;
      const open = s.activeChatId ? chatOf(s, s.activeChatId) : null; // it may be archived or outside the filter
      if (open?.unreadCount) void s.markChatRead(open.id).catch(() => {});
      if (s.newFrom && !s.newFrom.seen) useLannerStore.setState({ newFrom: { ...s.newFrom, seen: true } });
    };
    look();
    narrow?.addEventListener?.('change', look);
    return () => narrow?.removeEventListener?.('change', look);
  }, [channelOpen, chatInFront, detailsOpen, watching]);
  const [jumpTarget, setJumpTarget] = useState<{ messageId: string; still?: boolean } | null>(null);
  const [dockHeight, setDockHeight] = useState(64);

  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'obsidian' ? '#0f1412' : '#f0f3ed';
  }, [theme]);

  useEffect(() => {
    const { pathname, search } = window.location;
    if (pathname === '/slowmo' || search.includes('slowmo=1')) {
      useLannerStore.getState().setSlowMo(true);
    }
  }, []);

  const openChat = useCallback(
    (chatId: string) => {
      setChatInFront(true);
      const { activeChatId, chats, markChatRead, setOpenChannel } = useLannerStore.getState();
      setOpenChannel(null);
      if (activeChatId !== chatId) void selectChat(chatId);
      else if (chats.find((c) => c.id === chatId)?.markedUnread) void markChatRead(chatId);
      focusMessageBox();
    },
    [selectChat],
  );

  const { overPane, dropped, taken } = useFileDrop(chat?.id ?? null, openChat);

  // Older messages may have to be loaded first: only the last one asked for is gone to
  const lastJump = useRef(0);
  const openMessage = useCallback(
    (chatId: string, messageId: string) => {
      if (chatId === STATUS_CHAT) {
        const { refreshStatuses, setWatching, showNotice } = useLannerStore.getState();
        const look = () => {
          const whose = useLannerStore.getState().statuses.find((p) => p.posts.some((post) => post.id === messageId));
          if (whose) setWatching({ personId: whose.id, postId: messageId });
          else showNotice('This status is over');
        };
        void refreshStatuses().then(look, look);
        return;
      }
      setChatInFront(true);
      const mine = ++lastJump.current;
      useLannerStore.getState().setOpenChannel(null);
      const ready =
        useLannerStore.getState().activeChatId === chatId ? Promise.resolve() : selectChat(chatId);
      void ready
        .then(() => useLannerStore.getState().loadUntil(chatId, messageId))
        .then((there) => {
          if (mine !== lastJump.current || useLannerStore.getState().activeChatId !== chatId) return;
          if (there) setJumpTarget({ messageId });
          else useLannerStore.getState().showNotice(NOT_HERE);
        });
    },
    [selectChat],
  );

  const newChat = useCallback(() => {
    useLannerStore.getState().setListHidden(false);
    setPage('new');
  }, [setPage]);

  const jump = useCallback((messageId: string, still?: boolean) => {
    const { activeChatId, loadUntil } = useLannerStore.getState();
    if (!activeChatId) return;
    const mine = ++lastJump.current;
    void loadUntil(activeChatId, messageId).then((there) => {
      const s = useLannerStore.getState();
      if (mine !== lastJump.current || s.activeChatId !== activeChatId) return;
      if (there) setJumpTarget({ messageId, still });
      else s.showNotice(NOT_HERE);
    });
  }, []);
  const show = useCallback((messageId: string) => jump(messageId, true), [jump]);
  const openChatId = chat?.id;
  const needOlder = useCallback(() => {
    if (openChatId) void useLannerStore.getState().loadOlder(openChatId).catch(() => {});
  }, [openChatId]);
  const jumped = useCallback(() => setJumpTarget(null), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = useLannerStore.getState();
      const command = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
      // By the place of the key, so they work on an Arabic keyboard too
      if (command && (e.code === 'KeyK' || e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        s.setCommandPaletteOpen(!s.commandPaletteOpen);
        return;
      }
      if (command && e.code === 'KeyB') {
        e.preventDefault();
        s.setListHidden(!s.listHidden);
        return;
      }
      const covered = s.openChannel || s.lightboxMediaId || s.editingPhoto || s.forwarding || s.commandPaletteOpen || s.backupModalOpen || s.updateModalOpen || document.querySelector('[role="dialog"]');

      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (s.lightboxMediaId) s.setLightboxMediaId(null);
        else if (s.commandPaletteOpen) s.setCommandPaletteOpen(false);
        else if (s.backupModalOpen) s.setBackupModalOpen(false);
        else if (s.updateModalOpen) s.setUpdateModalOpen(false);
        else if (s.openChannel) return s.setOpenChannel(null);
        else if (s.selected) s.setSelected(null);
        else if (s.composer.mode !== 'idle') s.clearComposerTarget();
        else if (s.rightDrawer && s.personCard) s.setPersonCard(null);
        else if (s.rightDrawer === 'media') s.setRightDrawer('info');
        else if (s.rightDrawer) s.setRightDrawer(null);
        else setPage('chats');
        focusMessageBox();
        return;
      }
      if (covered || s.accounts.length === 0) return;

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const q = normalizeSearchText(s.chatSearchQuery.trim());
          const list = q ? s.chats.filter((c) => normalizeSearchText(c.title).includes(q)) : s.chats;
          // In the order they are seen, through the folded groups too
          const order =
            !q
              ? listRows(
                  s.chats,
                  () => true,
                  s.movedRows[s.activeAccountId ?? ''],
                  groupsCommunities(s.chatFilter),
                ).flatMap((r) => (r.kind === 'chat' ? [r] : []))
              : list.map((chat) => ({ chat, inside: false }));
          const at = order.findIndex((r) => r.chat.id === s.activeChatId);
          const next = order[at + (e.key === 'ArrowDown' ? 1 : -1)];
          e.preventDefault();
          if (next) {
            const { community } = next.chat;
            if (next.inside && community) s.setCommunityOpen(community.id, true);
            openChat(next.chat.id);
          }
        } else if (e.code === 'KeyN') {
          e.preventDefault();
          newChat();
        } else if (e.code === 'KeyM' && s.activeChatId) {
          e.preventDefault();
          focusLastMessage();
        } else if (e.code === 'KeyR' && s.activeChatId) {
          const last = [...(s.messagesByChat[s.activeChatId] ?? [])]
            .reverse()
            .find((m) => !m.deleted && !m.fromMe && m.kind !== 'system');
          e.preventDefault();
          if (last) s.setComposerMode('reply', last);
        }
        return;
      }

      // One key of an Arabic keyboard writes two letters: لا
      const letter = e.key.length === 1 || /^\p{Script=Arabic}{2}$/u.test(e.key) || (e.key === 'Unidentified' && /^Key[A-Z]$/.test(e.code));
      // A letter typed anywhere belongs in the message box. The focus moves
      // before the browser writes it, so the letter itself lands there too.
      if (e.ctrlKey || e.metaKey || !letter || e.key === ' ') return;
      if (isTypingTarget(e.target) || document.querySelector('[role="menu"]')) return;
      focusMessageBox();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [newChat, openChat]);

  const rootRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useState(savedListWidth);
  const mainRef = useRef<HTMLElement>(null);
  const playerShown = useVoicePlayerShown(chatInFront || !narrow());
  const barTop = (chat ? HEADER_HEIGHT + (pinned ? PINNED_HEIGHT : 0) : 0) + 8;
  const paneKey = `${listHidden ? '' : 'list'}${detailsOpen ? 'details' : ''}`;
  usePaneShift(mainRef, paneKey);

  return (
    <div
      ref={rootRef}
      className="relative flex h-full w-full overflow-hidden bg-bg text-ink select-none"
      style={{ '--slow': slowMo ? SLOW_MO_FACTOR : 1, '--list': listWidthCss(listWidth) } as React.CSSProperties}
    >
      <Rail page={page} onPage={setPage} />
      <AnimatePresence initial={false}>
        {!listHidden && (
          <Sidebar
            key="list"
            page={page}
            onPage={setPage}
            onOpenChat={openChat}
            onOpenMessage={openMessage}
          />
        )}
      </AnimatePresence>
      {!listHidden && <ListEdge rootRef={rootRef} width={listWidth} onWidth={setListWidth} />}

      <main
        ref={mainRef}
        className={cn(
          'relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden bg-bg max-[760px]:absolute max-[760px]:inset-0 max-[760px]:z-40 max-[760px]:transition-transform max-[760px]:duration-[260ms] max-[760px]:ease-(--ease)',
          !chatInFront && 'max-[760px]:translate-x-full',
        )}
      >
        <div aria-hidden="true" className="wallpaper pointer-events-none absolute inset-0" />
        <div className="contents" inert={channelOpen}>
        {chat ? (
          <>
            <Header
              chat={chat}
              details={details}
              pinned={pinned}
              onBack={() => setChatInFront(false)}
              onJumpToMessage={jump}
            />
            <Timeline
              key={chat.id}
              chatId={chat.id}
              isGroup={chat.isGroup}
              messages={messages}
              loading={loading}
              jumpTarget={jumpTarget}
              onJumpHandled={jumped}
              onJump={jump}
              onOpenMessage={openMessage}
              topInset={barTop + (playerShown ? PLAYER_HEIGHT : 0)}
              bottomInset={dockHeight + 6}
              widthKey={paneKey}
              onNeedOlder={needOlder}
            />
            <Composer
              chatId={chat.id}
              away={selecting || Boolean(chat.isBlocked || chat.hasLeft || chat.adminsOnly || chat.isOfficial)}
              onHeightChange={setDockHeight}
              onShowMessage={show}
              dropped={dropped}
              onDroppedTaken={taken}
            />
            <BottomBar chat={chat} messages={messages} />
          </>
        ) : (
          <div className="relative flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
            <LannerMark size={72} className="text-ink" />
            <p className="max-w-[420px] text-[15px] text-ink2 tabular-nums">
              {startError ? `Lanner couldn’t start: ${startError}` : initialized && !opening ? `Choose a chat, or press ${QUICK_SEARCH_KEYS} to find one` : <StartWords />}
            </p>
          </div>
        )}
        </div>
        <ChannelView
          onBack={() => {
            setChatInFront(false);
            useLannerStore.getState().setOpenChannel(null);
          }}
        />
        <VoicePlayer
          shown={playerShown}
          onOpenMessage={openMessage}
          small={narrow()}
          className="absolute inset-x-3 z-[26] mx-auto max-w-[560px]"
          style={{ top: barTop }}
        />
        <AnimatePresence>
          {overPane && (
            <Pop
              key="drop"
              away="scale(1.03)"
              className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-bg/80 px-6"
            >
              <p className="rounded-2xl border-2 border-dashed border-green-text px-10 py-8 text-center text-[20px] font-semibold text-ink">
                Drop to add it to your message
              </p>
            </Pop>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {slowMo && (
            <Pop
              key="slow"
              away="translateY(12px)"
              role="status"
              style={{ bottom: dockHeight + 8 }}
              className="absolute left-4 z-30 flex h-9 items-center gap-2 rounded-full bg-raised ps-3 pe-1 text-[12px] shadow-(--c-shadow)"
            >
              <Gauge size={16} strokeWidth={1.75} aria-hidden="true" className="text-star" />
              Slow animations
              <button
                type="button"
                onClick={() => useLannerStore.getState().setSlowMo(false)}
                className="press focus-ring-in h-7 rounded-full px-2.5 font-semibold hover:bg-hover"
              >
                Turn off
              </button>
            </Pop>
          )}
        </AnimatePresence>
      </main>

      <AnimatePresence>
        {detailsOpen && chat && (
          <Details key="details" chat={chat} details={details} onJumpToMessage={jump} onOpenChat={openChat} />
        )}
      </AnimatePresence>

      {/* In a narrow window the list lies over the chat, and the player over the list */}
      <VoicePlayer
        shown={playerShown && !chatInFront}
        onOpenMessage={openMessage}
        small
        className="absolute right-2 bottom-3 left-[72px] z-40 min-[760px]:hidden"
      />
      {/* At the foot of the list; without a list, over the message box */}
      <UpdateReady
        className="absolute left-[72px] z-30 w-[calc(var(--list)-24px)] max-w-[340px] min-w-[236px] max-[760px]:right-3 max-[760px]:w-auto"
        style={{ bottom: listHidden ? dockHeight + 12 : playerShown && !chatInFront ? PLAYER_HEIGHT + 20 : 12 }}
      />
      <VoiceSound />
      <PhotoViewer onJumpToMessage={jump} />
      <PdfViewer />
      <StatusViewer />
      <NewStatus />
      <JoinGroup
        onOpenChat={(chatId) => {
          setPage('chats');
          openChat(chatId);
        }}
      />
      <CallWindow />
      <SendAgain />
      <MessageInfo />
      <StickerCard />
      <FaceCard />
      <Reacted />
      <Ask />
      <QuickSearch onNewChat={newChat} onOpenChat={openChat} onOpenMessage={openMessage} />
      <Backups />
      <Updates />
      <LinkWindow />
      {nobody && <Welcome />}
      <NoticeBar above={dockHeight} />
    </div>
  );
}
