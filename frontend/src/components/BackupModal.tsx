import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  Lock,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/cn';
import { formatBytes, formatCount, formatSidebarTime } from '@/lib/format';
import {
  EXIT,
  prefersReducedMotion,
  SPRING_FLUID,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';
import type { BackupPhase } from '@/transport';

function getBackupStageLabel(phase: BackupPhase): string {
  switch (phase) {
    case 'snapshotting':
      return 'Creating atomic snapshot…';
    case 'encrypting':
      return 'Encrypting archive…';
    case 'verifying':
      return 'Verifying integrity…';
    case 'done':
      return 'Verified';
    case 'error':
      return 'Backup failed';
    case 'idle':
    default:
      return 'Ready';
  }
}

function triggerFileDownload(
  content: string,
  fileName: string,
  mimeType: string,
): void {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }

  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  if (typeof URL.revokeObjectURL === 'function') {
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 0);
  }
}

interface SwitchRowProps {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

function SwitchRow({ id, label, checked, disabled, onChange }: SwitchRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <label
        htmlFor={id}
        className="cursor-pointer select-none text-[13px] font-medium text-primary"
      >
        {label}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'bg-accent-solid' : 'bg-canvas border border-hairline-strong',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'block h-4 w-4 rounded-full bg-[#F5F3EE] transition-transform duration-150 will-change-transform',
            checked ? 'translate-x-6' : 'translate-x-1',
          )}
        />
      </button>
    </div>
  );
}

export function BackupModal() {
  const backupModalOpen = useLannerStore((s) => s.backupModalOpen);
  const setBackupModalOpen = useLannerStore((s) => s.setBackupModalOpen);
  const backups = useLannerStore((s) => s.backups);
  const backupProgress = useLannerStore((s) => s.backupProgress);
  const createBackup = useLannerStore((s) => s.createBackup);
  const activeChatId = useLannerStore((s) => s.activeChatId);
  const chats = useLannerStore((s) => s.chats);
  const exportChat = useLannerStore((s) => s.exportChat);
  const lastExportResult = useLannerStore((s) => s.lastExportResult);
  const slowMo = useLannerStore((s) => s.slowMo);

  const [includesMedia, setIncludesMedia] = useState(true);
  const [encrypted, setEncrypted] = useState(true);
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [passphraseError, setPassphraseError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'json' | 'html' | null>(
    null,
  );

  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const still = prefersReducedMotion();
  const fluid = scaleTransitionForSlowMo(SPRING_FLUID, slowMo);

  const activeChat = useMemo(
    () => (activeChatId ? chats.find((c) => c.id === activeChatId) ?? null : null),
    [activeChatId, chats],
  );

  const close = useCallback(() => {
    setBackupModalOpen(false);
  }, [setBackupModalOpen]);

  useEffect(() => {
    if (!backupModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [backupModalOpen, close]);

  const handleCreate = async () => {
    setActionError(null);
    if (encrypted && !passphrase.trim()) {
      setPassphraseError('Enter a passphrase to encrypt this snapshot.');
      return;
    }
    setPassphraseError(null);
    setBusy(true);
    try {
      await createBackup({
        encrypted,
        includesMedia,
        passphrase: encrypted ? passphrase : undefined,
      });
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Could not create snapshot. Check available disk space and try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (format: 'json' | 'html') => {
    if (!activeChatId) return;
    setActionError(null);
    setExportingFormat(format);
    try {
      const result = await exportChat(activeChatId, format, includesMedia);
      if (result) {
        const mimeType =
          format === 'json'
            ? 'application/json;charset=utf-8'
            : 'text/html;charset=utf-8';
        triggerFileDownload(result.exportContent, result.fileName, mimeType);
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Export failed. Please try again.',
      );
    } finally {
      setExportingFormat(null);
    }
  };

  const showProgress =
    backupProgress !== null && backupProgress.phase !== 'idle';

  return (
    <AnimatePresence>
      {backupModalOpen && (
        <motion.div
          key="backup-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Local backup manager"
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
            className="flex max-h-[88vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-surface"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
              <div className="flex items-center gap-2.5">
                <HardDrive
                  size={18}
                  strokeWidth={1.65}
                  aria-hidden="true"
                  className="text-accent-text"
                />
                <h2 className="text-[16px] font-semibold text-primary">
                  Local backups
                </h2>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close backup manager"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
              >
                <X size={16} strokeWidth={1.65} aria-hidden="true" />
              </button>
            </div>

            {/* Body */}
            <div className="space-y-5 overflow-y-auto overscroll-contain p-5">
              {/* Snapshot creation controls (no nested card borders) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-4">
                  <p className="text-[13px] leading-[1.45] text-secondary">
                    Saves a safe local copy without interrupting your chats.
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCreate()}
                    className="shrink-0 rounded-xl bg-accent-solid px-3.5 py-2 text-[13px] font-semibold text-[#FFFFFF] transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright disabled:opacity-50"
                  >
                    {busy ? 'Creating snapshot…' : 'Create snapshot'}
                  </button>
                </div>

                <div className="pt-1">
                  <SwitchRow
                    id="backup-include-media"
                    label="Include media"
                    checked={includesMedia}
                    disabled={busy}
                    onChange={setIncludesMedia}
                  />
                  <SwitchRow
                    id="backup-encrypt-aes"
                    label="Encrypt with AES-256-GCM"
                    checked={encrypted}
                    disabled={busy}
                    onChange={(next) => {
                      setEncrypted(next);
                      if (!next) setPassphraseError(null);
                    }}
                  />
                </div>

                {encrypted && (
                  <div className="space-y-1.5 pt-1">
                    <label
                      htmlFor="backup-passphrase"
                      className="block text-[12px] font-medium text-secondary"
                    >
                      Passphrase
                    </label>
                    <div className="flex items-center gap-2 rounded-xl border border-hairline-strong bg-canvas px-3 py-1.5 focus-within:ring-2 focus-within:ring-accent-bright">
                      <input
                        id="backup-passphrase"
                        type={showPassphrase ? 'text' : 'password'}
                        value={passphrase}
                        onChange={(e) => {
                          setPassphrase(e.target.value);
                          if (passphraseError && e.target.value.trim()) {
                            setPassphraseError(null);
                          }
                        }}
                        autoComplete="new-password"
                        placeholder="Enter encryption passphrase"
                        aria-invalid={Boolean(passphraseError)}
                        aria-describedby={
                          passphraseError ? 'backup-passphrase-error' : undefined
                        }
                        className="min-w-0 flex-1 bg-transparent text-[13px] text-primary placeholder:text-muted focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassphrase((v) => !v)}
                        aria-label={
                          showPassphrase ? 'Hide passphrase' : 'Show passphrase'
                        }
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                      >
                        {showPassphrase ? (
                          <EyeOff size={15} strokeWidth={1.65} aria-hidden="true" />
                        ) : (
                          <Eye size={15} strokeWidth={1.65} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {passphraseError && (
                      <p
                        id="backup-passphrase-error"
                        role="alert"
                        className="flex items-center gap-1.5 text-[12px] text-danger"
                      >
                        <AlertCircle
                          size={13}
                          strokeWidth={1.65}
                          aria-hidden="true"
                        />
                        <span>{passphraseError}</span>
                      </p>
                    )}
                  </div>
                )}

                {actionError && (
                  <p
                    role="alert"
                    className="flex items-center gap-1.5 text-[12px] text-danger"
                  >
                    <AlertCircle size={13} strokeWidth={1.65} aria-hidden="true" />
                    <span>{actionError}</span>
                  </p>
                )}

                {showProgress && backupProgress && (
                  <div aria-live="polite" className="space-y-1.5 pt-2">
                    <div className="flex items-center justify-between gap-2 text-[12px] tabular-nums">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 font-medium',
                          backupProgress.phase === 'done'
                            ? 'text-accent-text'
                            : backupProgress.phase === 'error'
                              ? 'text-danger'
                              : 'text-secondary',
                        )}
                      >
                        {backupProgress.phase === 'done' && (
                          <CheckCircle2
                            size={13}
                            strokeWidth={1.65}
                            aria-hidden="true"
                          />
                        )}
                        {getBackupStageLabel(backupProgress.phase)}
                      </span>
                      <span dir="ltr" className="text-secondary">
                        {backupProgress.progress}%
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-canvas">
                      <motion.div
                        initial={false}
                        animate={{ scaleX: backupProgress.progress / 100 }}
                        style={{ transformOrigin: 'left center' }}
                        transition={fluid}
                        className={cn(
                          'h-full w-full',
                          backupProgress.phase === 'error'
                            ? 'bg-danger'
                            : 'bg-accent',
                        )}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Per-chat export */}
              <div className="space-y-2.5 border-t border-hairline pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-[13px] font-semibold text-primary">
                      Export active conversation
                    </h3>
                    <p className="truncate text-[12px] text-secondary">
                      {activeChat ? activeChat.title : 'Select a conversation first'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={!activeChatId || exportingFormat !== null}
                      onClick={() => void handleExport('json')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline-strong bg-canvas px-3 text-[12px] font-medium text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright disabled:opacity-50"
                    >
                      <Download size={13} strokeWidth={1.65} aria-hidden="true" />
                      <span>
                        {exportingFormat === 'json'
                          ? 'Exporting…'
                          : 'Export JSON'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={!activeChatId || exportingFormat !== null}
                      onClick={() => void handleExport('html')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline-strong bg-canvas px-3 text-[12px] font-medium text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright disabled:opacity-50"
                    >
                      <Download size={13} strokeWidth={1.65} aria-hidden="true" />
                      <span>
                        {exportingFormat === 'html'
                          ? 'Exporting…'
                          : 'Export HTML'}
                      </span>
                    </button>
                  </div>
                </div>

                {lastExportResult && (
                  <p
                    aria-live="polite"
                    className="flex items-center gap-1.5 text-[12px] text-accent-text tabular-nums"
                  >
                    <CheckCircle2
                      size={13}
                      strokeWidth={1.65}
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      Exported {lastExportResult.fileName} (
                      {formatCount(lastExportResult.messageCount)} messages)
                    </span>
                  </p>
                )}
              </div>

              {/* Snapshot history */}
              <div className="border-t border-hairline pt-4">
                <h3 className="pb-2 text-[13px] font-semibold text-primary">
                  Snapshot history
                </h3>
                <div className="max-h-56 divide-y divide-hairline overflow-y-auto overscroll-contain">
                  {backups.length === 0 ? (
                    <p className="py-6 text-center text-[13px] text-secondary">
                      No snapshots yet.
                    </p>
                  ) : (
                    backups.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-primary">
                            {item.accountName}{' '}
                            <span
                              dir="ltr"
                              className="text-secondary tabular-nums"
                            >
                              · {formatSidebarTime(item.createdAt)}
                            </span>
                          </p>
                          <p
                            dir="ltr"
                            className="mt-0.5 text-[12px] text-secondary tabular-nums"
                          >
                            {formatBytes(item.sizeBytes)} ·{' '}
                            {formatCount(item.messageCount)} messages ·{' '}
                            {formatCount(item.mediaCount)} media
                          </p>
                        </div>
                        {item.encrypted && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-[12px] leading-none font-medium text-accent-text">
                            <Lock
                              size={12}
                              strokeWidth={1.65}
                              aria-hidden="true"
                            />
                            <span>Encrypted</span>
                          </span>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
