import { Gauge } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccountRail } from '@/components/AccountRail';
import { BackupModal } from '@/components/BackupModal';
import { ChatHeader } from '@/components/ChatHeader';
import { ChatSidebar } from '@/components/ChatSidebar';
import { CommandPalette } from '@/components/CommandPalette';
import { ComposerDock } from '@/components/ComposerDock';
import { LannerMark } from '@/components/LannerMark';
import { MediaLightbox } from '@/components/MediaLightbox';
import { MessageTimeline } from '@/components/MessageTimeline';
import { RightDrawer } from '@/components/RightDrawer';
import { UpdateModal } from '@/components/UpdateModal';
import { QUICK_SEARCH_KEYS } from '@/lib/platform';
import { normalizeSearchText } from '@/lib/format';
import {
  EXIT,
  SPRING_SNAPPY,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { usePaneShift } from '@/motion/usePaneShift';
import { useLannerStore } from '@/store/useLannerStore';

const EMPTY_MESSAGES: never[] = [];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export function AppShell() {
  const initialized = useLannerStore((s) => s.initialized);
  // Subscribe to the open chat only: this component is the message list's parent,
  // so an update in any other chat must not re-render it.
  const activeChat = useLannerStore((s) =>
    s.activeChatId
      ? (s.chats.find((c) => c.id === s.activeChatId) ??
        s.chatDetailsById[s.activeChatId] ??
        null)
      : null,
  );
  const activeDetails = useLannerStore((s) =>
    s.activeChatId ? s.chatDetailsById[s.activeChatId] : undefined,
  );
  const messagesLoading = useLannerStore((s) =>
    s.activeChatId ? s.messagesByChat[s.activeChatId] === undefined : false,
  );
  const activeMessages = useLannerStore((s) =>
    s.activeChatId
      ? (s.messagesByChat[s.activeChatId] ?? EMPTY_MESSAGES)
      : EMPTY_MESSAGES,
  );
  const rightDrawer = useLannerStore((s) => s.rightDrawer);
  const theme = useLannerStore((s) => s.theme);
  const slowMo = useLannerStore((s) => s.slowMo);

  const selectChat = useLannerStore((s) => s.selectChat);
  const setSlowMo = useLannerStore((s) => s.setSlowMo);
  const toggleSlowMo = useLannerStore((s) => s.toggleSlowMo);
  const setRightDrawer = useLannerStore((s) => s.setRightDrawer);
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);
  const setCommandPaletteOpen = useLannerStore((s) => s.setCommandPaletteOpen);
  const setBackupModalOpen = useLannerStore((s) => s.setBackupModalOpen);
  const setUpdateModalOpen = useLannerStore((s) => s.setUpdateModalOpen);
  const setComposerMode = useLannerStore((s) => s.setComposerMode);
  const clearComposerTarget = useLannerStore((s) => s.clearComposerTarget);

  const [jumpTarget, setJumpTarget] = useState<{
    messageId: string;
    still?: boolean;
  } | null>(null);
  const [headerHeight, setHeaderHeight] = useState(56);
  const [dockHeight, setDockHeight] = useState(76);

  // Sync <meta name="theme-color"> when switching Obsidian ↔ Alabaster
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (meta) {
      meta.content = theme === 'obsidian' ? '#0f0f0e' : '#eeebe3';
    }
  }, [theme]);

  // Honor /slowmo dev path or ?slowmo=1 query flag on initial load
  useEffect(() => {
    if (
      window.location.pathname === '/slowmo' ||
      window.location.search.includes('slowmo=1')
    ) {
      setSlowMo(true);
    }
  }, [setSlowMo]);

  // Global keyboard shortcuts: Cmd/Ctrl+K (physical KeyK for Arabic layouts), J/K, R, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Command palette toggle works on Arabic/non-Latin layouts via e.code
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        (e.code === 'KeyK' || e.key.toLowerCase() === 'k')
      ) {
        e.preventDefault();
        setCommandPaletteOpen(!useLannerStore.getState().commandPaletteOpen);
        return;
      }

      if (e.key === 'Escape') {
        if (e.defaultPrevented) {
          return;
        }
        const state = useLannerStore.getState();
        if (state.lightboxMediaId) {
          setLightboxMediaId(null);
        } else if (state.commandPaletteOpen) {
          setCommandPaletteOpen(false);
        } else if (state.backupModalOpen) {
          setBackupModalOpen(false);
        } else if (state.updateModalOpen) {
          setUpdateModalOpen(false);
        } else if (state.composer.mode !== 'idle') {
          clearComposerTarget();
        } else if (state.rightDrawer) {
          setRightDrawer(null);
        }
        return;
      }

      // Single-key navigation shortcuts only when no modifier, modal, or editable control is active
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (isEditableTarget(e.target)) return;

      const state = useLannerStore.getState();
      if (
        state.lightboxMediaId ||
        state.commandPaletteOpen ||
        state.backupModalOpen ||
        state.updateModalOpen
      ) {
        return;
      }

      const keyLower = e.key.toLowerCase();
      if (e.code === 'KeyJ' || keyLower === 'j' || e.code === 'KeyK' || keyLower === 'k') {
        const q = normalizeSearchText(state.chatSearchQuery.trim());
        const visible = q
          ? state.chats.filter((chat) => {
              if (normalizeSearchText(chat.title).includes(q)) return true;
              if (chat.subtitle && normalizeSearchText(chat.subtitle).includes(q))
                return true;
              if (
                chat.lastMessage?.body &&
                normalizeSearchText(chat.lastMessage.body).includes(q)
              )
                return true;
              return false;
            })
          : state.chats;
        if (visible.length === 0) return;

        const currentIdx = visible.findIndex((c) => c.id === state.activeChatId);
        const delta = e.code === 'KeyJ' || keyLower === 'j' ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? delta > 0
              ? 0
              : visible.length - 1
            : (currentIdx + delta + visible.length) % visible.length;
        const nextChat = visible[nextIdx];
        if (nextChat) {
          e.preventDefault();
          void selectChat(nextChat.id);
        }
        return;
      }

      if (e.code === 'KeyR' || keyLower === 'r') {
        const currentChatId = state.activeChatId;
        if (!currentChatId) return;
        const msgs = state.messagesByChat[currentChatId] ?? [];
        for (let i = msgs.length - 1; i >= 0; i -= 1) {
          const candidate = msgs[i];
          if (candidate && !candidate.deleted && candidate.kind !== 'system') {
            e.preventDefault();
            setComposerMode('reply', candidate);
            break;
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    clearComposerTarget,
    selectChat,
    setBackupModalOpen,
    setCommandPaletteOpen,
    setComposerMode,
    setLightboxMediaId,
    setRightDrawer,
    setUpdateModalOpen,
  ]);

  const handleJumpToMessage = useCallback((messageId: string) => {
    setJumpTarget({ messageId });
  }, []);

  const handleShowMessage = useCallback((messageId: string) => {
    setJumpTarget({ messageId, still: true });
  }, []);

  const handleJumpHandled = useCallback(() => setJumpTarget(null), []);

  const handlePaletteJump = useCallback(
    (chatId: string, messageId: string) => {
      void selectChat(chatId).then(() => {
        handleJumpToMessage(messageId);
      });
    },
    [handleJumpToMessage, selectChat],
  );

  const handleHeaderHeightChange = useCallback((h: number) => {
    if (h > 0) setHeaderHeight(h);
  }, []);

  const handleDockHeightChange = useCallback((h: number) => {
    if (h > 0) setDockHeight(h);
  }, []);

  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);

  const mainRef = useRef<HTMLElement>(null);
  const paneKey = rightDrawer !== null ? 'with-drawer' : 'full';
  usePaneShift(mainRef, paneKey);

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-canvas text-primary">
      <a
        href="#lanner-main-canvas"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:text-[14px] focus:text-primary focus:ring-2 focus:ring-accent-bright"
      >
        Skip to active conversation
      </a>

      {/* Column 1: Account Rail (60px) */}
      <AccountRail />

      {/* Column 2: Conversation Sidebar (284px–320px) */}
      <ChatSidebar />

      {/* Column 3: Main Message Canvas */}
      <main
        ref={mainRef}
        id="lanner-main-canvas"
        className="relative flex min-w-0 flex-1 flex-col bg-canvas"
        style={{ backgroundImage: 'var(--color-canvas-ambient)' }}
      >
        {activeChat ? (
          <>
            <ChatHeader
              chat={activeChat}
              details={activeDetails}
              onJumpToMessage={handleJumpToMessage}
              onHeightChange={handleHeaderHeightChange}
            />
            <MessageTimeline
              key={activeChat.id}
              chatId={activeChat.id}
              isGroup={activeChat.isGroup}
              messages={activeMessages}
              loading={messagesLoading}
              jumpTarget={jumpTarget}
              onJumpHandled={handleJumpHandled}
              topInset={headerHeight + 12}
              bottomInset={dockHeight + 10}
              widthKey={paneKey}
            />
            <ComposerDock
              chatId={activeChat.id}
              onHeightChange={handleDockHeightChange}
              onShowMessage={handleShowMessage}
            />
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <LannerMark size={28} className="text-secondary opacity-70" />
            <p className="mt-4 text-balance font-serif text-[18px] italic text-primary">
              {initialized ? (
                'Select a conversation'
              ) : (
                <>
                  Opening <span translate="no">Lanner</span>…
                </>
              )}
            </p>
            <p className="mt-1.5 max-w-[38ch] text-[14px] leading-[1.5] text-secondary">
              {initialized
                ? `Choose a thread from the sidebar or press ${QUICK_SEARCH_KEYS} to jump anywhere across your chats.`
                : 'Loading your local workspace and recent conversations…'}
            </p>
          </div>
        )}

        {/* Unobtrusive Slow-Mo Inspector HUD (dynamically anchored above ComposerDock) */}
        <AnimatePresence>
          {slowMo && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8, transition: leave }}
              transition={snappy}
              role="status"
              aria-live="polite"
              style={{ bottom: `${dockHeight + 12}px` }}
              className="absolute left-6 z-30 flex items-center gap-2 rounded-full border border-hairline bg-surface-elevated px-3 py-1.5 text-[12.5px] leading-none text-warning tabular-nums"
            >
              <Gauge size={14} strokeWidth={1.65} aria-hidden="true" />
              <span className="font-semibold leading-none">Motion 0.25×</span>
              <button
                type="button"
                onClick={toggleSlowMo}
                className="rounded-lg bg-surface-hover px-2 py-0.5 text-[11px] font-semibold leading-none text-primary transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
              >
                Reset
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Column 4: Slide-Out Right Drawer (optional) */}
      <AnimatePresence>
        {rightDrawer !== null && activeChat && (
          <RightDrawer
            key="right-drawer"
            chat={activeChat}
            details={activeDetails}
          />
        )}
      </AnimatePresence>

      {/* Milestones 4–5 Extracted Overlays & Modals */}
      <MediaLightbox />
      <CommandPalette onJumpToMessage={handlePaletteJump} />
      <BackupModal />
      <UpdateModal />
    </div>
  );
}
