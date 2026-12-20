import {
  ArrowUpCircle,
  Briefcase,
  Gauge,
  HardDrive,
  Moon,
  Sun,
  User,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { LannerMark } from '@/components/LannerMark';
import { getEarthyColor } from '@/components/Avatar';
import { cn } from '@/lib/cn';
import { formatCount, getInitials } from '@/lib/format';
import { SPRING_SNAPPY, scaleTransitionForSlowMo } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';

export function AccountRail() {
  const accounts = useLannerStore((s) => s.accounts);
  const activeAccountId = useLannerStore((s) => s.activeAccountId);
  const switchAccount = useLannerStore((s) => s.switchAccount);
  const theme = useLannerStore((s) => s.theme);
  const toggleTheme = useLannerStore((s) => s.toggleTheme);
  const slowMo = useLannerStore((s) => s.slowMo);
  const toggleSlowMo = useLannerStore((s) => s.toggleSlowMo);
  const updateState = useLannerStore((s) => s.updateState);
  const backupProgress = useLannerStore((s) => s.backupProgress);
  const setBackupModalOpen = useLannerStore((s) => s.setBackupModalOpen);
  const setUpdateModalOpen = useLannerStore((s) => s.setUpdateModalOpen);

  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);
  const showUpdateIndicator = updateState.phase !== 'up-to-date';
  const hasActionableUpdate =
    updateState.phase === 'available' ||
    updateState.phase === 'ready' ||
    updateState.phase === 'downloading' ||
    updateState.phase === 'verifying';
  const backupBusy =
    backupProgress !== null &&
    backupProgress.phase !== 'done' &&
    backupProgress.phase !== 'error';

  return (
    <aside
      aria-label="Accounts and workspace utilities"
      className="flex h-full w-[60px] shrink-0 select-none flex-col items-center border-r border-hairline bg-rail py-3"
    >
      {/* Brand mark */}
      <div
        className="flex h-9 w-9 items-center justify-center text-primary"
        title="Lanner"
        translate="no"
      >
        <LannerMark size={22} />
      </div>

      <div className="my-2.5 h-px w-6 bg-hairline" aria-hidden="true" />

      {/* Linked accounts */}
      <nav
        aria-label="Linked accounts"
        className="flex w-full flex-col items-center gap-2"
      >
        {accounts.map((account) => {
          const isActive = account.id === activeAccountId;
          const labelLower = (account.label || '').toLowerCase();
          const isPersonal =
            account.id === 'acc-personal' || labelLower === 'personal';
          const isWork = account.id === 'acc-work' || labelLower === 'work';
          const fallbackInitial = getInitials(
            account.label || account.displayName,
          ).slice(0, 1);
          const bgColor = getEarthyColor(account.id);
          const unreadLabel =
            account.unreadTotal > 0
              ? `, ${account.unreadTotal} unread`
              : '';

          return (
            <div
              key={account.id}
              className="relative flex h-10 w-10 items-center justify-center"
            >
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                transition={snappy}
                onClick={() => {
                  if (!isActive) {
                    void switchAccount(account.id);
                  }
                }}
                aria-label={`${account.label} account (${account.displayName})${unreadLabel}`}
                aria-pressed={isActive}
                title={`${account.label} · ${account.displayName}`}
                className={cn(
                  'relative flex h-[38px] w-[38px] items-center justify-center text-[12.5px] font-semibold text-[#F8F7F4]',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright focus-visible:ring-offset-2 focus-visible:ring-offset-rail',
                  isActive
                    ? 'rounded-[11px] ring-2 ring-hairline-strong ring-offset-2 ring-offset-rail'
                    : 'rounded-full opacity-85 hover:opacity-100',
                )}
                style={{ backgroundColor: bgColor }}
              >
                {isPersonal ? (
                  <User size={17} strokeWidth={1.65} aria-hidden="true" />
                ) : isWork ? (
                  <Briefcase size={16} strokeWidth={1.65} aria-hidden="true" />
                ) : (
                  <span className="leading-none">{fallbackInitial}</span>
                )}
              </motion.button>

              {/* Compact unread badge rendered outside faded button to preserve 5.48:1 contrast */}
              {!isActive && account.unreadTotal > 0 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute -top-0.5 -right-0.5 z-10 inline-flex h-[18px] items-center justify-center rounded-full bg-accent-solid text-[11px] font-semibold leading-none text-[#ffffff] tabular-nums ring-2 ring-rail',
                    account.unreadTotal >= 10
                      ? 'min-w-[18px] px-1.5'
                      : 'w-[18px]',
                  )}
                >
                  {account.unreadTotal > 99
                    ? '99+'
                    : formatCount(account.unreadTotal)}
                </span>
              )}
            </div>
          );
        })}
      </nav>

      {/* Bottom utilities */}
      <div className="mt-auto flex flex-col items-center gap-1.5 pt-3">
        {showUpdateIndicator && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.93 }}
            transition={snappy}
            onClick={() => setUpdateModalOpen(true)}
            aria-label={
              hasActionableUpdate
                ? `Update ${updateState.availableUpdate?.version ?? ''} available`
                : 'Check for updates'
            }
            title={
              hasActionableUpdate
                ? `Update available (${updateState.availableUpdate?.version ?? 'new'})`
                : 'Software updates'
            }
            className={cn(
              'relative flex h-9 w-9 items-center justify-center rounded-[10px] text-secondary transition-colors',
              'hover:bg-surface-hover hover:text-primary',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright focus-visible:ring-offset-1 focus-visible:ring-offset-rail',
              hasActionableUpdate && 'text-accent-text',
            )}
          >
            <ArrowUpCircle size={18} strokeWidth={1.65} aria-hidden="true" />
            {hasActionableUpdate && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 h-2 w-2 rounded-full bg-accent ring-2 ring-rail"
              />
            )}
          </motion.button>
        )}

        <motion.button
          type="button"
          whileTap={{ scale: 0.93 }}
          transition={snappy}
          onClick={() => setBackupModalOpen(true)}
          aria-label="Backup health and local exports"
          title="Backup health"
          className={cn(
            'relative flex h-9 w-9 items-center justify-center rounded-[10px] text-secondary transition-colors',
            'hover:bg-surface-hover hover:text-primary',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright focus-visible:ring-offset-1 focus-visible:ring-offset-rail',
          )}
        >
          <HardDrive size={18} strokeWidth={1.65} aria-hidden="true" />
          {backupBusy && (
            <span
              aria-hidden="true"
              className="absolute top-1 right-1 h-2 w-2 rounded-full bg-accent ring-2 ring-rail"
            />
          )}
        </motion.button>

        <AnimatePresence>
          {slowMo && (
            <motion.button
              key="slowmo-rail-btn"
              type="button"
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.85 }}
              whileTap={{ scale: 0.93 }}
              transition={snappy}
              onClick={toggleSlowMo}
              aria-label="Disable 0.25x motion inspector"
              aria-pressed={slowMo}
              title="Slow-mo active (0.25×)"
              className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-hairline bg-surface text-warning transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright focus-visible:ring-offset-1 focus-visible:ring-offset-rail"
            >
              <Gauge size={18} strokeWidth={1.65} aria-hidden="true" />
            </motion.button>
          )}
        </AnimatePresence>

        <motion.button
          type="button"
          whileTap={{ scale: 0.93 }}
          transition={snappy}
          onClick={toggleTheme}
          aria-label={
            theme === 'obsidian'
              ? 'Switch to Warm Alabaster light theme'
              : 'Switch to Warm Obsidian dark theme'
          }
          title={
            theme === 'obsidian'
              ? 'Switch to Warm Alabaster'
              : 'Switch to Warm Obsidian'
          }
          className={cn(
            'relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-[10px] text-secondary transition-colors',
            'hover:bg-surface-hover hover:text-primary',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright focus-visible:ring-offset-1 focus-visible:ring-offset-rail',
          )}
        >
          <AnimatePresence mode="sync" initial={false}>
            <motion.span
              key={theme}
              initial={{ opacity: 0, scale: 0.65, rotate: -35 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, scale: 0.65, rotate: 35 }}
              transition={snappy}
              className="absolute inset-0 flex items-center justify-center"
            >
              {theme === 'obsidian' ? (
                <Sun size={18} strokeWidth={1.65} aria-hidden="true" />
              ) : (
                <Moon size={18} strokeWidth={1.65} aria-hidden="true" />
              )}
            </motion.span>
          </AnimatePresence>
        </motion.button>
      </div>
    </aside>
  );
}
