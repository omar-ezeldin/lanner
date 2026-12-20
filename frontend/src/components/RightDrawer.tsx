import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  ExternalLink,
  FileCode2,
  FileJson,
  HardDrive,
  Link2,
  Lock,
  Mic,
  Pin,
  PinOff,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useRef, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatSidebarTime,
} from '@/lib/format';
import {
  SPRING_FLUID,
  SPRING_SNAPPY,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { useLannerStore, type RightDrawerTab } from '@/store/useLannerStore';
import type { ChatDetails, ChatSummary, MediaItem } from '@/transport';

const EMPTY_MEDIA: MediaItem[] = [];

interface RightDrawerProps {
  chat: ChatSummary;
  details?: ChatDetails;
}

const DRAWER_TABS: { id: Exclude<RightDrawerTab, null>; label: string }[] = [
  { id: 'info', label: 'Info' },
  { id: 'media', label: 'Media' },
  { id: 'backup', label: 'Backup' },
];

export function RightDrawer({ chat, details }: RightDrawerProps) {
  const rightDrawer = useLannerStore((s) => s.rightDrawer);
  const setRightDrawer = useLannerStore((s) => s.setRightDrawer);
  const mediaItems = useLannerStore(
    (s) => s.mediaByChat[chat.id] ?? EMPTY_MEDIA,
  );
  const backups = useLannerStore((s) => s.backups);
  const backupProgress = useLannerStore((s) => s.backupProgress);
  const lastExportResult = useLannerStore((s) => s.lastExportResult);
  const slowMo = useLannerStore((s) => s.slowMo);

  const togglePin = useLannerStore((s) => s.togglePin);
  const toggleMute = useLannerStore((s) => s.toggleMute);
  const toggleArchive = useLannerStore((s) => s.toggleArchive);
  const exportChat = useLannerStore((s) => s.exportChat);
  const createBackup = useLannerStore((s) => s.createBackup);
  const setBackupModalOpen = useLannerStore((s) => s.setBackupModalOpen);
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);

  const [exporting, setExporting] = useState<'json' | 'html' | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const fluid = scaleTransitionForSlowMo(SPRING_FLUID, slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);

  const imageMedia = mediaItems.filter((item) => item.kind === 'image');
  const voiceAndAudio = mediaItems.filter((item) => item.kind === 'audio');
  const linkItems = mediaItems.filter((item) => item.kind === 'link');
  const latestBackup = backups[0] ?? null;

  const handleExport = async (format: 'json' | 'html') => {
    setExporting(format);
    try {
      await exportChat(chat.id, format, true);
    } finally {
      setExporting(null);
    }
  };

  const handleQuickBackup = async () => {
    setCreatingBackup(true);
    try {
      await createBackup({ encrypted: true, includesMedia: true });
    } finally {
      setCreatingBackup(false);
    }
  };

  return (
    <>
      {/* Subtle backdrop scrim when drawer overlays below 1240px (avoids double elevation shadow) */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={fluid}
        onClick={() => setRightDrawer(null)}
        className="hidden max-[1239px]:fixed max-[1239px]:inset-0 max-[1239px]:z-30 max-[1239px]:block max-[1239px]:bg-[#0B0B0A]/45 max-[1239px]:backdrop-blur-[2px]"
      />
      <motion.aside
        aria-label="Conversation details drawer"
        initial={{ opacity: 0, x: 28 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 28 }}
        transition={fluid}
        className="flex h-full w-[320px] shrink-0 flex-col border-l border-hairline bg-sidebar max-[1239px]:absolute max-[1239px]:inset-y-0 max-[1239px]:right-0 max-[1239px]:z-40"
      >
      {/* Drawer Header & Tabs */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-hairline px-3">
        <div
          role="tablist"
          aria-label="Drawer sections"
          onKeyDown={(e) => {
            const currentIdx = DRAWER_TABS.findIndex(
              (t) => t.id === rightDrawer,
            );
            const safeIdx = currentIdx === -1 ? 0 : currentIdx;
            let nextIdx: number | null = null;
            if (e.key === 'ArrowRight') {
              nextIdx = (safeIdx + 1) % DRAWER_TABS.length;
            } else if (e.key === 'ArrowLeft') {
              nextIdx =
                (safeIdx - 1 + DRAWER_TABS.length) % DRAWER_TABS.length;
            } else if (e.key === 'Home') {
              nextIdx = 0;
            } else if (e.key === 'End') {
              nextIdx = DRAWER_TABS.length - 1;
            }
            if (nextIdx !== null) {
              e.preventDefault();
              const nextTab = DRAWER_TABS[nextIdx];
              if (nextTab) {
                setRightDrawer(nextTab.id);
                tabRefs.current[nextIdx]?.focus();
              }
            }
          }}
          className="flex flex-1 items-center rounded-[10px] bg-canvas p-0.5"
        >
          {DRAWER_TABS.map((tab, idx) => {
            const active = rightDrawer === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                tabIndex={active ? 0 : -1}
                aria-selected={active}
                onClick={() => setRightDrawer(tab.id)}
                className={cn(
                  'relative flex-1 rounded-[8px] px-2 py-1.5 text-[12.5px] font-normal transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                  active
                    ? 'font-semibold text-primary'
                    : 'text-secondary hover:text-primary',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="drawer-tab-pill"
                    transition={snappy}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-[8px] border border-hairline bg-surface"
                  />
                )}
                <span className="relative z-10 leading-none">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setRightDrawer(null)}
          aria-label="Close drawer"
          title="Close"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
        >
          <X size={16} strokeWidth={1.65} aria-hidden="true" />
        </button>
      </header>

      {/* Drawer Content */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
        <AnimatePresence mode="wait" initial={false}>
        {rightDrawer === 'info' && (
          <motion.div
            key="drawer-info"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={snappy}
            className="space-y-5"
          >
            {/* Profile summary */}
            <div className="flex flex-col items-center pt-1 text-center">
              <Avatar
                name={chat.title}
                seed={chat.id}
                size="xl"
                isGroup={chat.isGroup}
                isSelfChat={chat.isSelfChat}
                isOnline={
                  !chat.isSelfChat && !chat.isGroup && chat.presence !== 'offline'
                }
                surfaceRingClass="ring-sidebar"
              />
              <h3
                {...getBidiProps(chat.title)}
                className="mt-3 text-[16px] font-semibold leading-[1.4] text-primary"
              >
                {chat.title}
              </h3>
              {details?.phoneNumber && (
                <p
                  dir="ltr"
                  className="mt-0.5 text-[12.5px] text-secondary tabular-nums"
                >
                  {details.phoneNumber}
                </p>
              )}
              {details?.description && (
                <p
                  {...getBidiProps(details.description)}
                  className="mt-2 text-[12.5px] leading-[1.5] text-secondary"
                >
                  {details.description}
                </p>
              )}
            </div>

            {/* Quick toggles */}
            <div className="grid grid-cols-3 gap-2 border-y border-hairline py-3.5">
              <button
                type="button"
                onClick={() => void togglePin(chat.id)}
                aria-pressed={chat.isPinned}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-xl border py-2.5 text-[12.5px] font-normal transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                  chat.isPinned
                    ? 'border-hairline bg-surface font-medium text-accent-text hover:border-hairline-strong'
                    : 'border-hairline bg-surface text-secondary hover:text-primary',
                )}
              >
                {chat.isPinned ? (
                  <PinOff size={16} strokeWidth={1.65} aria-hidden="true" />
                ) : (
                  <Pin size={16} strokeWidth={1.65} aria-hidden="true" />
                )}
                <span>{chat.isPinned ? 'Unpin' : 'Pin'}</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleMute(chat.id)}
                aria-pressed={chat.isMuted}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-xl border py-2.5 text-[12.5px] font-normal transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                  chat.isMuted
                    ? 'border-accent/40 bg-accent-soft font-semibold text-accent-text'
                    : 'border-hairline bg-surface text-secondary hover:text-primary',
                )}
              >
                {chat.isMuted ? (
                  <Bell size={16} strokeWidth={1.65} aria-hidden="true" />
                ) : (
                  <BellOff size={16} strokeWidth={1.65} aria-hidden="true" />
                )}
                <span>{chat.isMuted ? 'Unmute' : 'Mute'}</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleArchive(chat.id)}
                aria-pressed={chat.isArchived}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-xl border py-2.5 text-[12.5px] font-normal transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                  chat.isArchived
                    ? 'border-accent/40 bg-accent-soft font-semibold text-accent-text'
                    : 'border-hairline bg-surface text-secondary hover:text-primary',
                )}
              >
                {chat.isArchived ? (
                  <ArchiveRestore
                    size={16}
                    strokeWidth={1.65}
                    aria-hidden="true"
                  />
                ) : (
                  <Archive size={16} strokeWidth={1.65} aria-hidden="true" />
                )}
                <span>{chat.isArchived ? 'Restore' : 'Archive'}</span>
              </button>
            </div>

            {/* Group members */}
            {details && details.participants.length > 0 && (
              <div>
                <h4 className="mb-2.5 text-[14px] font-semibold text-primary">
                  Members ({formatCount(details.participants.length)})
                </h4>
                <ul className="space-y-1">
                  {details.participants.map((member) => (
                    <li
                      key={member.id}
                      className="flex min-h-[44px] items-center justify-between gap-2.5 rounded-xl px-2 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar
                          name={member.displayName}
                          seed={member.id}
                          size="xs"
                          surfaceRingClass="ring-sidebar"
                        />
                        <div className="min-w-0">
                          <p
                            {...getBidiProps(member.displayName)}
                            className="truncate text-[14px] font-normal leading-[1.35] text-primary"
                          >
                            {member.displayName}
                          </p>
                          {member.phoneNumber && (
                            <p
                              dir="ltr"
                              className="truncate text-[11px] leading-[1.3] text-muted tabular-nums"
                            >
                              {member.phoneNumber}
                            </p>
                          )}
                        </div>
                      </div>
                      {member.role === 'admin' && (
                        <span className="shrink-0 text-[11px] leading-none text-secondary">
                          Admin
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </motion.div>
        )}

        {rightDrawer === 'media' && (
          <motion.div
            key="drawer-media"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={snappy}
            className="space-y-5"
          >
            {imageMedia.length === 0 &&
            voiceAndAudio.length === 0 &&
            linkItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <p className="text-balance font-serif text-[18px] italic text-secondary">
                  No shared media yet
                </p>
                <p className="mt-1 text-[12.5px] text-muted">
                  Photos, voice notes, and links from this chat appear here.
                </p>
              </div>
            ) : (
              <>
                {imageMedia.length > 0 && (
                  <div>
                    <h4 className="mb-2.5 text-[14px] font-semibold text-primary tabular-nums">
                      Photos ({formatCount(imageMedia.length)})
                    </h4>
                    <div className="grid grid-cols-2 gap-2">
                      {imageMedia.map((item) => (
                        <button
                          key={item.mediaId}
                          type="button"
                          onClick={() => setLightboxMediaId(item.mediaId)}
                          aria-label={`Open ${item.caption || item.fileName || 'photo'}`}
                          className="group overflow-hidden rounded-xl border border-hairline bg-surface text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                        >
                          <img
                            src={item.thumbUrl ?? item.url}
                            width={140}
                            height={108}
                            alt={item.caption || item.fileName || 'Shared media'}
                            loading="lazy"
                            className="h-24 w-full object-cover transition-transform group-hover:scale-[1.03]"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {voiceAndAudio.length > 0 && (
                  <div>
                    <h4 className="mb-2 text-[14px] font-semibold text-primary tabular-nums">
                      Voice notes ({formatCount(voiceAndAudio.length)})
                    </h4>
                    <ul className="space-y-1.5">
                      {voiceAndAudio.map((item) => {
                        const senderLabel = item.senderName || 'Voice note';
                        const senderBidi = getBidiProps(senderLabel);
                        return (
                          <li
                            key={item.mediaId}
                            className="flex items-center justify-between gap-2.5 rounded-xl bg-quote-inset px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <Mic
                                size={14}
                                strokeWidth={1.65}
                                aria-hidden="true"
                                className="shrink-0 text-accent-text"
                              />
                              <span
                                className={cn(
                                  'truncate text-start text-[12.5px] font-normal text-primary',
                                  senderBidi.dir === 'rtl'
                                    ? 'leading-[1.5]'
                                    : 'leading-[1.35]',
                                )}
                              >
                                <bdi
                                  dir={senderBidi.dir}
                                  lang={senderBidi.lang}
                                >
                                  {senderLabel}
                                </bdi>
                              </span>
                            </div>
                            <span
                              dir="ltr"
                              className="shrink-0 text-[11px] leading-none text-muted tabular-nums"
                            >
                              {item.durationMs
                                ? formatDuration(item.durationMs)
                                : formatSidebarTime(item.createdAt)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {linkItems.length > 0 && (
                  <div>
                    <h4 className="mb-2 text-[14px] font-semibold text-primary tabular-nums">
                      Links ({formatCount(linkItems.length)})
                    </h4>
                    <ul className="space-y-1.5">
                      {linkItems.map((item) => (
                        <li key={item.mediaId}>
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="flex items-center justify-between gap-2 rounded-xl bg-quote-inset px-3 py-2 text-[12.5px] text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Link2
                                size={14}
                                strokeWidth={1.65}
                                aria-hidden="true"
                                className="shrink-0 text-accent-text"
                              />
                              <span
                                dir="ltr"
                                className="truncate text-secondary"
                              >
                                {item.url}
                              </span>
                            </span>
                            <ExternalLink
                              size={12}
                              strokeWidth={1.65}
                              aria-hidden="true"
                              className="shrink-0 text-muted"
                            />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </motion.div>
        )}

        {rightDrawer === 'backup' && (
          <motion.div
            key="drawer-backup"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={snappy}
            className="space-y-5"
          >
            <div className="space-y-3">
              <div className="flex items-center gap-2.5">
                <HardDrive
                  size={17}
                  strokeWidth={1.65}
                  aria-hidden="true"
                  className="text-accent-text"
                />
                <h4 className="text-[14px] font-semibold text-primary">
                  Local encrypted vault
                </h4>
              </div>

              {latestBackup ? (
                <div className="space-y-1 text-[12.5px] text-secondary tabular-nums">
                  <p>
                    Latest snapshot:{' '}
                    <span className="font-semibold text-primary">
                      {formatSidebarTime(latestBackup.createdAt)}
                    </span>
                  </p>
                  <p>
                    {formatCount(latestBackup.messageCount)} messages ·{' '}
                    {formatBytes(latestBackup.sizeBytes)}
                  </p>
                  {latestBackup.encrypted && (
                    <p className="inline-flex items-center gap-1 pt-0.5 text-[11px] leading-none text-accent-text">
                      <Lock size={11} strokeWidth={1.65} aria-hidden="true" />
                      <span>AES-256-GCM verified</span>
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-[12.5px] text-secondary">
                  No local snapshots recorded yet for this account.
                </p>
              )}

              {backupProgress && backupProgress.phase !== 'done' && (
                <div aria-live="polite">
                  <div className="flex justify-between text-[11px] leading-none text-secondary tabular-nums">
                    <span>
                      {backupProgress.phase === 'snapshotting'
                        ? 'Snapshotting…'
                        : backupProgress.phase === 'encrypting'
                          ? 'Encrypting…'
                          : 'Verifying…'}
                    </span>
                    <span>{backupProgress.progress}%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-canvas">
                    <motion.div
                      initial={false}
                      animate={{ scaleX: backupProgress.progress / 100 }}
                      style={{ transformOrigin: 'left center' }}
                      transition={fluid}
                      className="h-full w-full bg-accent"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  disabled={creatingBackup}
                  onClick={() => void handleQuickBackup()}
                  className="w-full rounded-lg bg-accent-solid px-3 py-2 text-[12.5px] font-semibold text-[#ffffff] transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright disabled:opacity-50"
                >
                  {creatingBackup ? 'Creating snapshot…' : 'Create snapshot now'}
                </button>
                <button
                  type="button"
                  onClick={() => setBackupModalOpen(true)}
                  className="w-full rounded-lg border border-hairline bg-surface px-3 py-2 text-[12.5px] font-normal text-primary transition-colors hover:border-hairline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                >
                  Open backup manager
                </button>
              </div>
            </div>

            <div className="border-t border-hairline pt-4">
              <h4 className="text-[14px] font-semibold text-primary">
                Portable export
              </h4>
              <p className="mt-1 text-[12.5px] leading-[1.45] text-secondary">
                Save this conversation locally in an open, human-readable format.
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('json')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-hairline bg-surface px-3 py-2 text-[12.5px] font-normal text-primary transition-colors hover:border-hairline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright disabled:opacity-50"
                >
                  <FileJson size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span>{exporting === 'json' ? 'Exporting…' : 'Export JSON'}</span>
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('html')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-hairline bg-surface px-3 py-2 text-[12.5px] font-normal text-primary transition-colors hover:border-hairline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright disabled:opacity-50"
                >
                  <FileCode2 size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span>{exporting === 'html' ? 'Exporting…' : 'Export HTML'}</span>
                </button>
              </div>
              {lastExportResult && (
                <p
                  aria-live="polite"
                  className="mt-2.5 rounded-lg bg-quote-inset px-3 py-2 text-[12.5px] text-secondary tabular-nums"
                >
                  Saved{' '}
                  <span className="font-semibold text-primary">
                    {lastExportResult.fileName}
                  </span>{' '}
                  ({formatCount(lastExportResult.messageCount)} messages,{' '}
                  {formatBytes(lastExportResult.sizeBytes)})
                </p>
              )}
            </div>
          </motion.div>
        )}
        </AnimatePresence>
      </div>
    </motion.aside>
    </>
  );
}
