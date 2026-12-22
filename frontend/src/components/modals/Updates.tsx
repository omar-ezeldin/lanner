import { useCallback } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Progress } from '@/components/ui/Progress';
import { formatBytes } from '@/lib/format';
import { useLannerStore } from '@/store/useLannerStore';

/** The few marks release notes use: headings, points and **bold**. Never as HTML. */
function Notes({ markdown }: { markdown: string }) {
  return (
    <ul className="space-y-2 text-[14px] leading-5 text-ink2">
      {markdown
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => (
          <li key={line}>
            {line
              .replace(/^[-*]\s+/, '')
              .split(/\*\*|`/)
              .map((part, i) =>
                i % 2 ? (
                  <strong key={i} className="font-semibold text-ink">
                    {part}
                  </strong>
                ) : (
                  part
                ),
              )}
          </li>
        ))}
    </ul>
  );
}

export function Updates() {
  const open = useLannerStore((s) => s.updateModalOpen);
  const setOpen = useLannerStore((s) => s.setUpdateModalOpen);
  const close = useCallback(() => setOpen(false), [setOpen]);
  return (
    <Dialog open={open} onClose={close} title="Updates" width={460}>
      <Body />
    </Dialog>
  );
}

function Body() {
  const state = useLannerStore((s) => s.updateState);
  const check = useLannerStore((s) => s.checkForUpdates);
  const download = useLannerStore((s) => s.downloadUpdate);
  const apply = useLannerStore((s) => s.applyUpdate);
  const { phase, availableUpdate: update } = state;
  // The store keeps what went wrong and shows it here
  const run = (what: () => Promise<unknown>) => () => void what().catch(() => {});

  const moving = phase === 'downloading' || phase === 'verifying' || phase === 'restarting';
  const status = {
    idle: '',
    checking: 'Looking for a new version',
    available: update ? formatBytes(update.assetSizeBytes) : '',
    downloading: `${formatBytes(state.bytesDownloaded)} of ${formatBytes(state.totalBytes)}`,
    verifying: 'Checking that it really comes from Lanner',
    ready: 'Installs when you close Lanner',
    restarting: 'Restarting',
    'up-to-date': '',
    error: '',
  }[phase];

  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain px-6 pt-1 pb-6">
      <p className="text-[14px] text-ink2 tabular-nums">
        You have version {state.currentVersion}
        {state.channel === 'canary' && ', a test version'}
      </p>

      <div key={phase === 'error' ? 'error' : (update?.version ?? 'none')} className="content-in pt-5">
        {phase === 'error' ? (
          <div role="alert" className="text-[14px]">
            <p className="font-semibold text-danger">Couldn’t look for updates</p>
            <p className="pt-1 text-ink2">{state.error || 'Check your connection and try again.'}</p>
            <p className="pt-3 text-ink2">
              You can also{' '}
              <a
                href="https://github.com/omar-ezeldin/lanner/releases"
                target="_blank"
                rel="noreferrer noopener"
                className="focus-ring rounded-sm text-(--c-link) underline decoration-current/40 underline-offset-2 hover:decoration-current"
              >
                download it yourself
              </a>{' '}
              and install it over this one. Your chats stay.
            </p>
          </div>
        ) : update ? (
          <>
            <h3 className="pb-2 text-[15px] font-semibold text-ink tabular-nums">New in {update.version}</h3>
            <Notes markdown={update.notesMarkdown} />
          </>
        ) : (
          phase !== 'checking' && <p className="text-[15px] text-ink">Lanner is up to date.</p>
        )}
      </div>

      <div className="pt-5 pb-3">
        <Progress value={phase === 'downloading' ? state.progress : 100} shown={moving} />
      </div>
      <div className="flex items-center justify-between gap-4">
        <p aria-live="polite" className="min-w-0 text-[14px] text-ink2 tabular-nums">
          <span key={phase} className="content-in">
            {status}
          </span>
        </p>
        {phase === 'error' ? (
          <Button main data-first onClick={run(check)}>
            Try again
          </Button>
        ) : phase === 'ready' || phase === 'restarting' ? (
          <Button main data-first disabled={phase === 'restarting'} onClick={run(apply)}>
            Restart to update
          </Button>
        ) : update ? (
          <Button main data-first disabled={phase !== 'available'} onClick={run(download)}>
            Download
          </Button>
        ) : (
          <Button data-first disabled={phase === 'checking'} onClick={run(check)}>
            Check again
          </Button>
        )}
      </div>
    </div>
  );
}
