import { useEffect, useState } from 'react';
import { Progress } from '@/components/ui/Progress';
import { useLannerStore } from '@/store/useLannerStore';
import type { AccountSummary } from '@/transport';

/** Short breaks happen all day and end by themselves: nobody has to read about them. */
const QUIET_FOR_MS = 3000;

interface Said {
  text: string;
  action?: 'link' | 'connect';
  label?: string;
}

function problemOf(account: AccountSummary): Said | null {
  if (account.connectionState === 'qr_required') {
    return { text: 'This phone took Lanner off its linked devices.', action: 'link', label: 'Link again' };
  }
  if (account.connectionState === 'connected') {
    return account.heldBack
      ? { text: 'New messages can’t be saved. The disk may be full. They come once there is room again.' }
      : null;
  }
  switch (account.problem) {
    case 'replaced':
      return { text: 'Lanner is open for this phone somewhere else.', action: 'connect', label: 'Use it here' };
    case 'banned':
      return { text: 'WhatsApp paused this number for a while. Your phone says for how long.' };
    case 'outdated':
      return { text: 'WhatsApp wants a newer Lanner. Look under Settings, Updates.', action: 'connect', label: 'Try again' };
    case 'storage':
      return { text: 'The files of this account can’t be opened.', action: 'connect', label: 'Try again' };
    default:
      return { text: 'Not connected. Trying again…' };
  }
}

/** Over the list: what the phone still hands over, or why nothing new comes in. */
export function Connection() {
  const account = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId));
  const openLinking = useLannerStore((s) => s.openLinking);
  const reconnectAccount = useLannerStore((s) => s.reconnectAccount);
  const showNotice = useLannerStore((s) => s.showNotice);
  const said = account ? problemOf(account) : null;
  const waits = said !== null && !said.action && !account?.problem;
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!waits) return;
    const id = window.setTimeout(() => setLate(true), QUIET_FOR_MS);
    return () => window.clearTimeout(id);
  }, [waits, account?.id]);

  if (!account) return null;
  if (said && (!waits || late)) {
    return (
      <div role="status" className="content-in mx-3 mt-1.5 flex items-center gap-3 rounded-xl bg-raised px-3.5 py-2.5 text-[13px] leading-[18px] text-ink">
        <span className="min-w-0 flex-1">{said.text}</span>
        {said.action && (
          <button
            type="button"
            onClick={() => {
              if (said.action === 'link') openLinking(account.id);
              else reconnectAccount(account.id).catch(() => showNotice('WhatsApp can’t be reached'));
            }}
            className="press focus-ring shrink-0 rounded-lg px-1.5 py-1 font-semibold text-green-text hover:underline"
          >
            {said.label}
          </button>
        )}
      </div>
    );
  }
  const { syncProgress } = account;
  if (syncProgress === undefined) return null;
  return (
    <div role="status" className="content-in mx-3 mt-1.5 rounded-xl bg-raised px-3.5 pt-2.5 pb-3 text-[13px] text-ink">
      <p className="mb-2 flex justify-between gap-3">
        Getting old chats from your phone
        {syncProgress > 0 && <span className="text-ink2 tabular-nums">{syncProgress}%</span>}
      </p>
      <Progress value={syncProgress} shown />
    </div>
  );
}
