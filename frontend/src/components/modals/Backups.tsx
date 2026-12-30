import { Eye, EyeOff, Lock } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Caret } from '@/components/ui/Caret';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { IconButton } from '@/components/ui/IconButton';
import { Progress } from '@/components/ui/Progress';
import { Swap } from '@/components/ui/Swap';
import { Switch } from '@/components/ui/Switch';
import { cn } from '@/lib/cn';
import { formatBytes, formatCount, formatSidebarTime } from '@/lib/format';
import { chatOf, useLannerStore } from '@/store/useLannerStore';
import type { BackupPhase } from '@/transport';

const PHASES: Record<BackupPhase, string> = {
  idle: '',
  snapshotting: 'Copying your chats',
  encrypting: 'Locking the copy',
  verifying: 'Checking the copy',
  done: 'Backed up',
  error: 'The backup failed',
};

export function Backups() {
  const open = useLannerStore((s) => s.backupModalOpen);
  const setOpen = useLannerStore((s) => s.setBackupModalOpen);
  const close = useCallback(() => setOpen(false), [setOpen]);
  return (
    <Dialog open={open} onClose={close} title="Backups" width={480}>
      <Body />
    </Dialog>
  );
}

function Body() {
  const backups = useLannerStore((s) => s.backups);
  const progress = useLannerStore((s) => s.backupProgress);
  const createBackup = useLannerStore((s) => s.createBackup);
  const exportChat = useLannerStore((s) => s.exportChat);
  const saveText = useLannerStore((s) => s.saveText);
  const showNotice = useLannerStore((s) => s.showNotice);
  const chat = useLannerStore((s) => chatOf(s, s.activeChatId));

  const [withPhotos, setWithPhotos] = useState(true);
  const [locked, setLocked] = useState(true);
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const start = async () => {
    setFailed('');
    if (locked && !password.trim()) {
      setMissing(true);
      document.getElementById('backup-password')?.focus();
      return;
    }
    setBusy(true);
    try {
      await createBackup({
        encrypted: locked,
        includesMedia: withPhotos,
        passphrase: locked ? password : undefined,
      });
    } catch (error) {
      setFailed(
        error instanceof Error
          ? error.message
          : 'The backup didn’t work. Check your free disk space and try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const save = async (format: 'json' | 'html') => {
    if (!chat) return;
    setFailed('');
    setSaving(true);
    try {
      const result = await exportChat(chat.id, format, withPhotos);
      if (result) {
        const kept = await saveText(result.exportContent, result.fileName, format === 'json' ? 'application/json' : 'text/html');
        // The app says it itself, with a way to the folder
        if (kept && !useLannerStore.getState().opensFiles) showNotice(`Saved ${formatCount(result.messageCount)} messages`);
      }
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'Saving didn’t work. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const running = progress !== null && progress.phase !== 'idle';

  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain px-6 pt-1 pb-6">
      <p className="text-[14px] text-ink2">A copy of all your chats, kept on this computer.</p>

      <div className="-mx-3 pt-3">
        <Choice label="Photos and voice messages too" on={withPhotos} disabled={busy} onChange={setWithPhotos} />
        <Choice
          label="Lock it with a password"
          on={locked}
          disabled={busy}
          onChange={(on) => {
            setLocked(on);
            setMissing(false);
          }}
        />
      </div>

      {/* Its place stays when it is off: the window must not change height under the pointer */}
      <div className={cn('fade', !locked && 'opacity-40')}>
        <div className="relative mt-1 flex h-11 items-center rounded-xl bg-inset ps-4 pe-1 focus-within:outline-2 focus-within:outline-green">
          <input
            id="backup-password"
            data-first
            aria-label="Password"
            type={visible ? 'text' : 'password'}
            value={password}
            disabled={!locked || busy}
            autoComplete="new-password"
            placeholder="Password"
            aria-invalid={missing}
            aria-describedby="backup-password-note"
            onChange={(e) => {
              setPassword(e.target.value);
              setMissing(false);
            }}
            onKeyDown={(e) => e.key === 'Enter' && !busy && void start()}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink3"
          />
          <Caret />
          <IconButton
            label={visible ? 'Hide the password' : 'Show the password'}
            size={36}
            disabled={!locked}
            onClick={() => setVisible((v) => !v)}
          >
            <Swap id={visible ? 'hide' : 'show'}>
              {visible ? (
                <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
              )}
            </Swap>
          </IconButton>
        </div>
        <p
          id="backup-password-note"
          role={missing ? 'alert' : undefined}
          className={cn('pt-1.5 text-[12px]', missing ? 'text-danger' : 'text-ink3')}
        >
          {missing ? 'Type a password, or turn the lock off.' : 'Without it nobody can open the backup, not even you. Lanner can’t put a backup back yet.'}
        </p>
      </div>

      <div className="flex items-center justify-between gap-4 pt-4">
        <p aria-live="polite" className="min-w-0 text-[14px] text-ink2 tabular-nums">
          {running && (
            <span key={progress.phase} className="content-in">
              {PHASES[progress.phase]}
              {busy && `, ${progress.progress}%`}
            </span>
          )}
        </p>
        <Button main disabled={busy} onClick={() => void start()}>
          Back up now
        </Button>
      </div>
      <div className="pt-3">
        <Progress value={progress?.progress ?? 0} shown={busy} failed={progress?.phase === 'error'} />
      </div>
      {failed && (
        <p role="alert" className="content-in pt-1 text-[14px] text-danger">
          {failed}
        </p>
      )}

      {backups.length > 0 && (
        <>
          <h3 className="pt-3 pb-1 text-[12px] font-semibold text-green-text">Earlier backups</h3>
          <ul>
            {backups.map((b) => (
              <li key={b.id} className="content-in flex h-13 items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[14px] text-ink">
                    {b.accountName}, {formatSidebarTime(b.createdAt)}
                  </p>
                  <p className="text-[12px] text-ink2 tabular-nums">
                    {formatCount(b.messageCount)} messages, {formatBytes(b.sizeBytes)}
                  </p>
                </div>
                {b.encrypted && (
                  <span title="Locked with a password" className="text-ink2">
                    <Lock size={16} strokeWidth={1.75} aria-label="Locked with a password" />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {chat && (
        <>
          <h3 className="own-ink pt-4 pb-2 text-[12px] font-semibold text-green-text">
            Only the chat with <bdi>{chat.title}</bdi>
          </h3>
          <div className="flex flex-wrap gap-2">
            <Button disabled={saving} onClick={() => void save('html')}>
              Save as a page
            </Button>
            <Button disabled={saving} onClick={() => void save('json')}>
              Save as data (JSON)
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function Choice({
  label,
  on,
  disabled,
  onChange,
}: {
  label: string;
  on: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="focus-ring-in flex h-11 w-full items-center justify-between gap-4 rounded-xl px-3 text-start text-[15px] text-ink hover:bg-hover disabled:opacity-50"
    >
      {label}
      <Switch on={on} />
    </button>
  );
}
