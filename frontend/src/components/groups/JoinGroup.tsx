import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { formatCount } from '@/lib/format';
import { inviteCode } from '@/lib/groups';
import { useLannerStore } from '@/store/useLannerStore';
import type { GroupInvite } from '@/transport';

/** Shows which group a link leads to before anybody there notices you. */
export function JoinGroup({ onOpenChat }: { onOpenChat: (chatId: string) => void }) {
  const link = useLannerStore((s) => s.joining);
  const setJoining = useLannerStore((s) => s.setJoining);
  return createPortal(
    <Dialog open={link !== null} title="Join a group" width={400} onClose={() => setJoining(null)}>
      {link !== null && <Body start={link} onOpenChat={onOpenChat} />}
    </Dialog>,
    document.body,
  );
}

function Body({ start, onOpenChat }: { start: string; onOpenChat: (chatId: string) => void }) {
  const { lookAtInvite, joinGroup, setJoining, showNotice } = useLannerStore.getState();
  const [link, setLink] = useState(start);
  const [found, setFound] = useState<GroupInvite | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const code = inviteCode(link);

  useEffect(() => {
    setFound(null);
    setFailed('');
    if (!code) return;
    let gone = false;
    lookAtInvite(code).then(
      (group) => !gone && setFound(group),
      (error: unknown) => !gone && setFailed(error instanceof Error ? error.message : 'Couldn’t look at this link. Try again.'),
    );
    return () => {
      gone = true;
    };
  }, [code, lookAtInvite]);

  const go = (chatId: string) => {
    setJoining(null);
    onOpenChat(chatId);
  };
  const join = async () => {
    if (!found || !code || busy) return;
    if (found.isIn) return go(found.id);
    setBusy(true);
    setFailed('');
    try {
      const joined = await joinGroup(code);
      if (joined?.chat) go(joined.chat.id);
      else {
        setJoining(null);
        showNotice('Asked to join. An admin has to agree first.');
      }
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'You didn’t join. Try again.');
      setBusy(false);
    }
  };
  const wrong = link.trim() !== '' && !code;

  return (
    <div className="px-6 pt-2 pb-6">
      {!start && <Field label="Invite link" placeholder="https://chat.whatsapp.com/…" value={link} onChange={setLink} max={300} first />}
      {(wrong || failed) && (
        <p role="alert" className="content-in px-1 pt-2 text-[14px] leading-5 text-danger">
          {failed || 'This isn’t a link to a group.'}
        </p>
      )}
      {code && !failed && (
        <div className="flex min-h-[212px] flex-col items-center justify-center pt-3 text-center">
          {found ? (
            <div className="content-in flex w-full flex-col items-center">
              <Avatar name={found.title} seed={found.id} url={found.avatarUrl} isGroup size={88} />
              <h3 className="own-ink mt-3 max-w-full text-[20px] leading-7 font-semibold break-words text-ink">
                <bdi>{found.title}</bdi>
              </h3>
              <p className="text-[14px] text-ink2 tabular-nums">
                {found.isCommunity ? 'Community, ' : ''}
                {found.memberCount === 1 ? '1 member' : `${formatCount(found.memberCount)} members`}
              </p>
              {found.description && (
                <p dir="auto" className="mt-2 max-h-[100px] w-full overflow-y-auto text-[14px] leading-5 break-words whitespace-pre-wrap text-ink2">
                  {found.description}
                </p>
              )}
              <Button main data-first disabled={busy} onClick={() => void join()} className="mt-5 w-full">
                {found.isIn ? 'Open the chat' : busy ? 'Joining' : found.needsApproval ? 'Ask to join' : 'Join the group'}
              </Button>
              {!found.isIn && <p className="mt-3 text-[12px] text-ink2">Everybody in it sees your number.</p>}
            </div>
          ) : (
            <p role="status" className="text-[14px] text-ink2">
              Looking at the link
            </p>
          )}
        </div>
      )}
    </div>
  );
}
