import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useCallback, useEffect } from 'react';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';
import {
  EXIT,
  prefersReducedMotion,
  SPRING_FLUID,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

/**
 * Safely renders inline `**bold**` and `` `code` `` markdown spans without
 * using `dangerouslySetInnerHTML`.
 */
function renderInlineMarkdown(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="font-semibold text-primary">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-primary"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

function ReleaseNotes({ markdown }: { markdown: string }) {
  const lines = markdown.split('\n');
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  let blockKey = 0;

  const flushBullets = () => {
    if (bullets.length === 0) return;
    blocks.push(
      <ul
        key={`ul-${blockKey++}`}
        className="space-y-1.5 ps-4 text-[13px] leading-[1.5] text-secondary"
      >
        {bullets.map((item, idx) => (
          <li key={idx} className="list-disc marker:text-secondary">
            {renderInlineMarkdown(item)}
          </li>
        ))}
      </ul>,
    );
    bullets = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushBullets();
      continue;
    }

    const headingMatch = /^#{1,4}\s+(.*)$/.exec(line);
    if (headingMatch) {
      flushBullets();
      blocks.push(
        <h4
          key={`h-${blockKey++}`}
          className="text-[13px] font-semibold text-primary"
        >
          {renderInlineMarkdown(headingMatch[1]!)}
        </h4>,
      );
      continue;
    }

    const bulletMatch = /^[-*]\s+(.*)$/.exec(line);
    if (bulletMatch) {
      bullets.push(bulletMatch[1]!);
      continue;
    }

    flushBullets();
    blocks.push(
      <p
        key={`p-${blockKey++}`}
        className="text-[13px] leading-[1.5] text-secondary"
      >
        {renderInlineMarkdown(line)}
      </p>,
    );
  }

  flushBullets();

  return <div className="space-y-2">{blocks}</div>;
}

export function UpdateModal() {
  const updateModalOpen = useLannerStore((s) => s.updateModalOpen);
  const setUpdateModalOpen = useLannerStore((s) => s.setUpdateModalOpen);
  const updateState = useLannerStore((s) => s.updateState);
  const checkForUpdates = useLannerStore((s) => s.checkForUpdates);
  const downloadUpdate = useLannerStore((s) => s.downloadUpdate);
  const applyUpdate = useLannerStore((s) => s.applyUpdate);
  const theme = useLannerStore((s) => s.theme);
  const slowMo = useLannerStore((s) => s.slowMo);

  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const still = prefersReducedMotion();
  const fluid = scaleTransitionForSlowMo(SPRING_FLUID, slowMo);
  const info = updateState.availableUpdate;

  const close = useCallback(() => {
    setUpdateModalOpen(false);
  }, [setUpdateModalOpen]);

  useEffect(() => {
    if (!updateModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close, updateModalOpen]);

  const handleCheck = () => {
    void checkForUpdates().catch(() => {
      // Store transitions phase to 'error' with recovery message
    });
  };

  const handleDownload = () => {
    void downloadUpdate().catch(() => {
      // Handled via store error state
    });
  };

  const handleApply = () => {
    void applyUpdate().catch(() => {
      // Handled via store error state
    });
  };

  const isCanary = updateState.channel === 'canary';
  const channelBadgeClass = isCanary
    ? theme === 'obsidian'
      ? 'bg-[#D4A359]/18 text-[#E8C37C]'
      : 'bg-[#A9752B]/12 text-[#7C5317]'
    : 'bg-accent-soft text-accent-text';

  const isBusy =
    updateState.phase === 'checking' ||
    updateState.phase === 'downloading' ||
    updateState.phase === 'verifying' ||
    updateState.phase === 'restarting';

  return (
    <AnimatePresence>
      {updateModalOpen && (
        <motion.div
          key="update-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Lanner software updates"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: leave }}
          transition={fluid}
          onClick={close}
          className="fixed inset-0 z-50 flex items-center justify-center overscroll-contain bg-[#0B0B0A]/65 p-4"
        >
          <motion.div
            initial={still ? { opacity: 0 } : { opacity: 0, transform: 'translateY(10px) scale(0.98)' }}
            animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
            exit={still ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px) scale(0.98)', transition: leave }}
            transition={fluid}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-[500px] flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-surface"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
              <div className="flex items-center gap-2.5">
                <ArrowUpCircle
                  size={18}
                  strokeWidth={1.65}
                  aria-hidden="true"
                  className="text-accent-text"
                />
                <h2 className="text-[16px] font-semibold text-primary">
                  Software updates
                </h2>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close software updates"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
              >
                <X size={16} strokeWidth={1.65} aria-hidden="true" />
              </button>
            </div>

            {/* Body */}
            <div className="space-y-4 overflow-y-auto overscroll-contain p-5">
              {/* Installed version & channel badge */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-secondary">
                  Installed version
                </span>
                <div className="flex items-center gap-2">
                  <span
                    dir="ltr"
                    className="font-mono text-[13px] text-primary tabular-nums"
                  >
                    v{updateState.currentVersion}
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full px-2.5 py-1 text-[12px] leading-none font-medium capitalize',
                      channelBadgeClass,
                    )}
                  >
                    {updateState.channel}
                  </span>
                </div>
              </div>

              {/* Error banner */}
              {updateState.phase === 'error' && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 border-t border-hairline pt-4 text-[13px] text-danger"
                >
                  <AlertCircle
                    size={16}
                    strokeWidth={1.65}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0"
                  />
                  <div className="space-y-1">
                    <p className="font-medium">Update check failed</p>
                    <p className="text-secondary">
                      {updateState.error ||
                        'Could not verify signed releases right now. Check your connection and try again.'}
                    </p>
                  </div>
                </div>
              )}

              {/* Available update release notes */}
              {info && updateState.phase !== 'error' ? (
                <div className="space-y-3 border-t border-hairline pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      dir="ltr"
                      className="text-[14px] font-semibold text-primary tabular-nums"
                    >
                      Version {info.version}
                    </p>
                    <div className="flex items-center gap-3">
                      {updateState.phase === 'ready' && (
                        <span className="inline-flex items-center gap-1 text-[12px] leading-none font-medium text-accent-text">
                          <ShieldCheck
                            size={12}
                            strokeWidth={1.65}
                            aria-hidden="true"
                          />
                          <span>SHA-256 verified</span>
                        </span>
                      )}
                      {info.signatureVerified && (
                        <span className="inline-flex items-center gap-1 text-[12px] leading-none font-medium text-accent-text">
                          <ShieldCheck
                            size={12}
                            strokeWidth={1.65}
                            aria-hidden="true"
                          />
                          <span>Ed25519 verified</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <ReleaseNotes markdown={info.notesMarkdown} />

                  <p
                    dir="ltr"
                    className="font-mono text-[12px] text-secondary tabular-nums"
                  >
                    {info.assetFile} · {formatBytes(info.assetSizeBytes)}
                  </p>
                </div>
              ) : updateState.phase !== 'error' ? (
                <div className="flex items-center gap-2 border-t border-hairline pt-4 text-[13px] text-secondary">
                  <CheckCircle2
                    size={16}
                    strokeWidth={1.65}
                    aria-hidden="true"
                    className="shrink-0 text-accent-text"
                  />
                  <span>
                    {updateState.phase === 'up-to-date' ? (
                      <>
                        <span translate="no">Lanner</span> is up to date.
                      </>
                    ) : (
                      'Check GitHub Releases for signed builds.'
                    )}
                  </span>
                </div>
              ) : null}

              {/* Progress bar for downloading / verifying / restarting */}
              {(updateState.phase === 'downloading' ||
                updateState.phase === 'verifying' ||
                updateState.phase === 'restarting') && (
                <div aria-live="polite" className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2 text-[12px] text-secondary tabular-nums">
                    <span className="font-medium text-primary">
                      {updateState.phase === 'verifying'
                        ? 'Verifying SHA-256 & Ed25519 signature…'
                        : updateState.phase === 'restarting'
                          ? 'Flushing WAL & restarting…'
                          : 'Downloading update…'}
                    </span>
                    <span dir="ltr">{updateState.progress}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-canvas">
                    <motion.div
                      initial={false}
                      animate={{
                        scaleX:
                          updateState.phase === 'downloading'
                            ? updateState.progress / 100
                            : 1,
                      }}
                      style={{ transformOrigin: 'left center' }}
                      transition={fluid}
                      className="h-full w-full bg-accent"
                    />
                  </div>
                  {updateState.totalBytes > 0 &&
                    updateState.phase === 'downloading' && (
                      <p dir="ltr" className="text-[12px] text-secondary tabular-nums">
                        {formatBytes(updateState.bytesDownloaded)} /{' '}
                        {formatBytes(updateState.totalBytes)}
                      </p>
                    )}
                </div>
              )}

              {/* Footer actions */}
              <div className="flex items-center justify-end gap-2 pt-2">
                {updateState.phase === 'error' ? (
                  <button
                    type="button"
                    onClick={handleCheck}
                    className="rounded-xl bg-accent-solid px-3.5 py-2 text-[13px] font-semibold text-[#FFFFFF] transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                  >
                    Try again
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleCheck}
                    disabled={isBusy}
                    className="rounded-xl border border-hairline-strong bg-canvas px-3.5 py-2 text-[13px] font-medium text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright disabled:opacity-50"
                  >
                    {updateState.phase === 'checking'
                      ? 'Checking…'
                      : 'Check for updates'}
                  </button>
                )}

                {updateState.phase === 'available' && (
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="rounded-xl bg-accent-solid px-3.5 py-2 text-[13px] font-semibold text-[#FFFFFF] transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                  >
                    Download update
                  </button>
                )}

                {updateState.phase === 'ready' && (
                  <button
                    type="button"
                    onClick={handleApply}
                    className="rounded-xl bg-accent-solid px-3.5 py-2 text-[13px] font-semibold text-[#FFFFFF] transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                  >
                    Flush WAL &amp; restart
                  </button>
                )}

                {updateState.phase === 'restarting' && (
                  <button
                    type="button"
                    disabled
                    className="rounded-xl bg-accent-solid px-3.5 py-2 text-[13px] font-semibold text-[#FFFFFF] opacity-70"
                  >
                    Restarting…
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
