import { BadgeCheck, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { Caret } from '@/components/ui/Caret';
import { Count } from '@/components/ui/Count';
import { getBidiProps } from '@/lib/bidi';
import { channelCode } from '@/lib/channels';
import { cn } from '@/lib/cn';
import { formatCount, formatSidebarTime, normalizeSearchText } from '@/lib/format';
import { messagePreview } from '@/lib/preview';
import { useLannerStore } from '@/store/useLannerStore';
import type { Channel } from '@/transport';

/** The channels you follow. They never stand between the chats, and never make a sound. */
export function ChannelsPage() {
  const channels = useLannerStore((s) => s.channels);
  const open = useLannerStore((s) => s.openChannel);
  const { refreshChannels, setOpenChannel, lookAtChannel } = useLannerStore.getState();
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState('');
  const [looking, setLooking] = useState(false);
  useEffect(() => {
    refreshChannels().catch(() => setFailed('Couldn’t load your channels. Close this page and try again.'));
  }, [refreshChannels]);

  const code = channelCode(query);
  // A pasted link opens its channel right away: there is nothing else to do with it
  useEffect(() => {
    if (!code) return;
    let gone = false;
    setLooking(true);
    setFailed('');
    lookAtChannel(code)
      .then(
        () => !gone && setQuery(''),
        (error: unknown) => !gone && setFailed(error instanceof Error ? error.message : 'Couldn’t look at this link. Try again.'),
      )
      .finally(() => !gone && setLooking(false));
    return () => {
      gone = true;
      setLooking(false);
    };
  }, [code, lookAtChannel]);

  const words = normalizeSearchText(query.trim());
  const shown = (channels ?? []).filter((c) => code || normalizeSearchText(c.name).includes(words));
  return (
    <>
      <div className="px-3 pb-2">
        <label className="relative flex h-10 items-center rounded-full bg-raised px-1 focus-within:outline-2 focus-within:outline-green-text">
          <span className="flex w-9 justify-center text-ink2">
            <Search size={18} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <input
            type="search"
            dir="auto"
            value={query}
            aria-label="Search your channels, or paste a link"
            placeholder="Search, or paste a link"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setFailed('');
            }}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink3"
          />
          <Caret />
        </label>
        {(failed || looking) && (
          <p role={failed ? 'alert' : 'status'} className={cn('content-in px-3 pt-2 text-[14px]', failed ? 'text-danger' : 'text-ink2')}>
            {failed || 'Looking at the link'}
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {shown.map((c) => (
          <Row key={c.id} channel={c} open={c.id === open} onOpen={() => setOpenChannel(c.id)} />
        ))}
        {channels && shown.length === 0 && !failed && (
          <p className="px-6 pt-12 text-center text-[14px] leading-5 text-ink2">
            {words ? 'No channel of yours has this name' : 'You follow no channels yet. Paste a link to one above.'}
          </p>
        )}
      </div>
    </>
  );
}

function Row({ channel, open, onOpen }: { channel: Channel; open: boolean; onOpen: () => void }) {
  const { last, unread = 0 } = channel;
  const text = last ? messagePreview(last) : channel.followers > 0 ? `${formatCount(channel.followers)} followers` : 'No posts yet';
  return (
    <button
      type="button"
      data-channel={channel.id}
      aria-current={open ? 'true' : undefined}
      onClick={onOpen}
      className={cn('focus-ring-in flex h-[72px] w-full items-center gap-3 rounded-xl px-2.5 text-start', open ? 'bg-active' : 'hover:bg-hover')}
    >
      <Avatar name={channel.name} seed={channel.id} url={channel.avatarUrl} size={48} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <bdi className="truncate text-[15px] font-semibold text-ink">{channel.name}</bdi>
          {channel.verified && <BadgeCheck size={15} strokeWidth={2} aria-label="Verified" className="shrink-0 text-green-text" />}
          {last && <span className={cn('ms-auto shrink-0 ps-2 text-[12px] tabular-nums', unread ? 'font-semibold text-green-text' : 'text-ink2')}>{formatSidebarTime(last.createdAt)}</span>}
        </span>
        <span className="flex items-center gap-2">
          <span {...getBidiProps(text)} className="min-w-0 flex-1 truncate text-[14px] text-ink2">
            {text}
          </span>
          {unread > 0 && <Count value={unread} />}
        </span>
      </span>
    </button>
  );
}
