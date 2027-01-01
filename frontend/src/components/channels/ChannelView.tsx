import { ArrowLeft, BadgeCheck, Copy, Download, EllipsisVertical, Eye, FileText, SmilePlus, UserMinus, X } from 'lucide-react';
import { AnimatePresence, useIsPresent } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Voice } from '@/components/chat/Bubble';
import { Gif, VideoMark } from '@/components/chat/Clip';
import { VideoPlayer } from '@/components/modals/VideoPlayer';
import { renderText } from '@/components/chat/text';
import { EmojiGrid } from '@/components/composer/EmojiGrid';
import { BigAvatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuItem, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { Still } from '@/components/ui/Still';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { copyText, saveFile } from '@/lib/copy';
import { fileTitle, formatBytes, formatCount, formatDateSeparator, formatMessageTime, getDayKey } from '@/lib/format';
import { Pop } from '@/motion/Pop';
import { useLannerStore } from '@/store/useLannerStore';
import type { Channel, ChannelPost, MediaAttachment } from '@/transport';

const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
const NONE: ChannelPost[] = [];

/** A channel, over the place of the chat. There is nothing to write in: only its owner posts. */
export function ChannelView({ onBack }: { onBack: () => void }) {
  const id = useLannerStore((s) => s.openChannel);
  const channel = useLannerStore((s) => (id ? (s.channels?.find((c) => c.id === id) ?? (s.lookedChannel?.id === id ? s.lookedChannel : undefined)) : undefined));
  return (
    <AnimatePresence>
      {channel && (
        <Pop key="channel" away="translateY(10px)" className="absolute inset-0 z-[34] flex flex-col bg-bg">
          <div aria-hidden="true" className="wallpaper pointer-events-none absolute inset-0" />
          <Body key={channel.id} channel={channel} onBack={onBack} />
        </Pop>
      )}
    </AnimatePresence>
  );
}

function Body({ channel, onBack }: { channel: Channel; onBack: () => void }) {
  const posts = useLannerStore((s) => (s.messagesByChat[channel.id] as ChannelPost[] | undefined) ?? NONE);
  const { loadPosts, followChannel, seeChannel, setOpenChannel, showNotice } = useLannerStore.getState();
  const [state, setState] = useState<'loading' | 'there' | 'failed'>(posts.length ? 'there' : 'loading');
  const [first, setFirst] = useState(false); // the oldest one is here
  const [busy, setBusy] = useState(false);
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);
  const [big, setBig] = useState<MediaAttachment | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const older = useRef(false);

  const load = useCallback(() => {
    setState((now) => (now === 'there' ? now : 'loading'));
    loadPosts(channel.id).then(
      () => setState('there'),
      () => setState((now) => (now === 'there' ? now : 'failed')),
    );
  }, [channel.id, loadPosts]);
  useEffect(load, [load]);
  useEffect(() => list.current?.focus({ preventScroll: true }), []);

  // Read once it is on the screen
  const newest = posts.at(-1)?.serverId;
  useEffect(() => {
    if (!newest) return;
    const see = () => {
      if (!document.hidden) void seeChannel(channel.id).catch(() => {});
    };
    see();
    document.addEventListener('visibilitychange', see);
    return () => document.removeEventListener('visibilitychange', see);
  }, [channel.id, newest, seeChannel]);

  // It opens at the newest one and stays there; older ones above don't move what is read
  const was = useRef<{ oldest?: string; height: number; atEnd: boolean }>({ height: 0, atEnd: true });
  const oldest = posts[0]?.id;
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (was.current.atEnd) el.scrollTop = el.scrollHeight;
    else if (was.current.oldest !== oldest) el.scrollTop += el.scrollHeight - was.current.height;
    was.current = { ...was.current, oldest, height: el.scrollHeight };
  }, [oldest, posts]);
  // Pictures take their place late
  const inside = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!inside.current || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      const el = list.current;
      if (el && was.current.atEnd) el.scrollTop = el.scrollHeight;
      if (el) was.current.height = el.scrollHeight;
    });
    watch.observe(inside.current);
    return () => watch.disconnect();
  }, []);
  const onScroll = () => {
    const el = list.current!;
    was.current.atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (el.scrollTop > 300 || older.current || first || !posts[0]) return;
    older.current = true;
    loadPosts(channel.id, posts[0].serverId)
      .then((more) => !more && setFirst(true))
      .catch(() => {})
      .finally(() => (older.current = false));
  };

  const follow = async (on: boolean) => {
    setBusy(true);
    try {
      await followChannel(channel.id, on);
      showNotice(on ? `You follow ${channel.name}` : `You don’t follow ${channel.name} any more`, on ? undefined : () => void follow(true));
    } catch (error) {
      showNotice(error instanceof Error && error.message ? error.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <header className="relative z-10 flex h-[60px] shrink-0 items-center gap-3 border-b border-line bg-panel px-4 max-[760px]:ps-2">
        <IconButton label="Back" onClick={onBack} className="min-[760px]:hidden">
          <ArrowLeft size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <BigAvatar name={channel.name} seed={channel.id} url={channel.avatarUrl} size={40} />
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1.5 text-[15px] leading-5 font-semibold text-ink">
            <bdi className="truncate">{channel.name}</bdi>
            {channel.verified && <BadgeCheck size={16} strokeWidth={2} aria-label="Verified" className="shrink-0 text-green-text" />}
          </h2>
          <p className="truncate text-[12px] text-ink2 tabular-nums">{channel.followers > 0 ? `${formatCount(channel.followers)} followers` : 'Channel'}</p>
        </div>
        {!channel.following && (
          <Button main disabled={busy} onClick={() => void follow(true)} className="content-in h-9">
            Follow
          </Button>
        )}
        {(channel.following || channel.link) && (
          <IconButton label="More" aria-haspopup="menu" onClick={(e) => setMenuAt(pointBelow(e.currentTarget, e.detail === 0))}>
            <EllipsisVertical size={20} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
        )}
        <IconButton label="Close the channel (Esc)" onClick={() => setOpenChannel(null)} className="max-[760px]:hidden">
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <Menu at={menuAt} label="Channel" onClose={() => setMenuAt(null)}>
          {channel.link && (
            <MenuItem
              icon={Copy}
              onSelect={() => {
                setMenuAt(null);
                copyText(channel.link!, 'Link copied');
              }}
            >
              Copy the link
            </MenuItem>
          )}
          {channel.following && (
            <MenuItem
              icon={UserMinus}
              danger
              onSelect={() => {
                setMenuAt(null);
                void follow(false);
              }}
            >
              Stop following
            </MenuItem>
          )}
        </Menu>
      </header>

      <div ref={list} role="log" aria-label={`Posts of ${channel.name}`} tabIndex={-1} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 outline-none">
        <div ref={inside} className="mx-auto flex min-h-full max-w-[560px] flex-col justify-end pt-4">
          {(first || (posts.length > 0 && posts.length < 10)) && channel.description && (
            <p {...getBidiProps(channel.description)} className="own-ink content-in mx-auto mb-2 max-w-[440px] text-center text-[14px] leading-5 break-words whitespace-pre-wrap text-ink2">
              {channel.description}
            </p>
          )}
          {posts.map((post, i) => (
            <div key={post.id}>
              {(i === 0 || getDayKey(posts[i - 1]!.createdAt) !== getDayKey(post.createdAt)) && (
                <p className="mx-auto my-3 w-fit rounded-full bg-raised px-3 py-1 text-[12px] font-semibold text-ink2 tabular-nums">{formatDateSeparator(post.createdAt)}</p>
              )}
              <Post post={post} onPicture={setBig} />
            </div>
          ))}
          {posts.length === 0 && (
            <div className="content-in m-auto flex flex-col items-center gap-4 text-center text-[14px] text-ink2" role="status">
              {state === 'loading' ? 'Loading the posts' : state === 'failed' ? 'Couldn’t load the posts' : 'WhatsApp has no posts to show from this channel'}
              {state === 'failed' && <Button onClick={load}>Try again</Button>}
            </div>
          )}
        </div>
      </div>
      <Picture media={big} onClose={() => setBig(null)} />
    </>
  );
}

function Post({ post, onPicture }: { post: ChannelPost; onPicture: (media: MediaAttachment) => void }) {
  const [at, setAt] = useState<MenuPoint | null>(null);
  const [all, setAll] = useState(false);
  const { reactToPost, showNotice } = useLannerStore.getState();
  const { media } = post;
  const counts = useMemo(() => Object.entries(post.counts ?? {}).sort((a, b) => b[1] - a[1]), [post.counts]);
  const shown = counts.slice(0, 5);
  const react = (emoji: string) => {
    setAt(null);
    reactToPost(post, post.myReaction === emoji ? '' : emoji).catch((error: unknown) =>
      showNotice(error instanceof Error && error.message ? error.message : 'Couldn’t react. Try again.'),
    );
  };
  const url = media?.fullUrl;
  const picture = media?.kind === 'image' || media?.kind === 'sticker';
  const high = media?.width && media.height ? Math.min(460, Math.round((media.height / media.width) * 548)) : 320;
  return (
    <article className="mb-3">
      <div className="w-full rounded-2xl bg-in p-1.5 text-ink">
        {media && picture && (
          <button type="button" aria-label="Open the photo" onClick={() => onPicture(media)} className="focus-ring relative block w-full overflow-hidden rounded-xl bg-inset" style={{ height: high }}>
            <Still kind="image" thumbUrl={media.thumbUrl} url={url} previewUrl={media.previewUrl} className={media.kind === 'sticker' ? 'object-contain p-4' : undefined} />
          </button>
        )}
        {media?.kind === 'video' && (
          media.gif ? (
            <div className="overflow-hidden rounded-xl"><Gif media={media} /></div>
          ) : (
            <button type="button" aria-label="Play the video" onClick={() => onPicture(media)} className="press focus-ring relative block w-full overflow-hidden rounded-xl bg-inset" style={{ height: high }}>
              <Still kind="video" thumbUrl={media.thumbUrl} previewUrl={media.previewUrl} />
              <VideoMark durationMs={media.durationMs} />
            </button>
          )
        )}
        {media && !picture && media.kind !== 'video' && (
          <button
            type="button"
            onClick={() => url && saveFile(url, media.fileName ?? 'file')}
            className="focus-ring-in flex h-14 w-full items-center gap-3 rounded-xl bg-inset px-3 text-start"
          >
            <FileText size={22} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-ink2" />
            <span className="min-w-0 flex-1">
              <bdi className="block truncate text-left text-[14px]">{fileTitle(media.fileName, media.mimeType)}</bdi>
              <span className="block text-[12px] text-ink2 tabular-nums">{formatBytes(media.sizeBytes)}</span>
            </span>
            <Download size={18} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-ink2" />
          </button>
        )}
        {post.voiceNote && (
          <div className="px-1.5 pt-1">
            <Voice message={post} />
          </div>
        )}
        {post.poll && (
          <div className="px-2 pt-1">
            <p {...getBidiProps(post.poll.question)} className="own-ink text-[15px] font-semibold">
              {post.poll.question}
            </p>
            <ul className="pt-1 text-[14px] leading-6">
              {post.poll.options.map((o) => (
                <li key={o.id} {...getBidiProps(o.label)}>
                  {o.label}
                </li>
              ))}
            </ul>
            <p className="pt-1 text-[12px] text-ink2">You can vote on your phone.</p>
          </div>
        )}
        {post.body && !post.poll && (
          <div {...getBidiProps(post.body)} data-selectable className="own-ink px-2 pt-1.5 text-[15px] leading-[22px] break-words whitespace-pre-wrap select-text">
            {renderText(post.body, post.mentions)}
          </div>
        )}
        <p className="flex items-center justify-end gap-1.5 px-2 pt-0.5 pb-0.5 text-[12px] text-ink2 tabular-nums">
          {post.views ? (
            <span className="flex items-center gap-1" title={`Seen ${formatCount(post.views)} times`}>
              <Eye size={13} strokeWidth={1.75} aria-hidden="true" />
              {formatCount(post.views)}
            </span>
          ) : null}
          <time dateTime={post.createdAt}>{formatMessageTime(post.createdAt)}</time>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1 px-1 pt-1">
        {shown.map(([emoji, count]) => (
          <button
            key={emoji}
            type="button"
            aria-pressed={post.myReaction === emoji}
            aria-label={`${emoji} ${count}. ${post.myReaction === emoji ? 'Take yours back' : 'React with it too'}`}
            onClick={() => react(emoji)}
            className={cn(
              'press focus-ring content-in flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[14px] tabular-nums',
              post.myReaction === emoji ? 'bg-green-soft font-semibold text-green-text' : 'bg-raised text-ink2 hover:text-ink',
            )}
          >
            <span>{emoji}</span>
            <span className="text-[12px]">{formatCount(count)}</span>
          </button>
        ))}
        <button
          type="button"
          aria-label="React"
          title="React"
          aria-haspopup="menu"
          onClick={(e) => {
            setAll(false);
            setAt(pointBelow(e.currentTarget, e.detail === 0));
          }}
          className="press focus-ring flex h-8 w-8 items-center justify-center rounded-full text-ink2 hover:bg-hover hover:text-ink"
        >
          <SmilePlus size={18} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <Menu at={at} label="React" onClose={() => setAt(null)}>
          {all ? (
            <EmojiGrid onPick={react} />
          ) : (
            <div className="flex">
              {QUICK.map((emoji) => (
                <button key={emoji} type="button" role="menuitem" aria-label={emoji} onClick={() => react(emoji)} className="press focus-ring-in flex h-10 w-10 items-center justify-center rounded-full text-[22px] hover:bg-hover">
                  {emoji}
                </button>
              ))}
              <button type="button" role="menuitem" aria-label="All emoji" onClick={() => setAll(true)} className="press focus-ring-in flex h-10 w-10 items-center justify-center rounded-full text-ink2 hover:bg-hover">
                <SmilePlus size={19} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          )}
        </Menu>
      </div>
    </article>
  );
}

/** It stops as soon as it is closed, not when it has faded away. */
function Film({ media }: { media: MediaAttachment }) {
  const here = useIsPresent();
  const id = media.mediaId ?? '';
  return <VideoPlayer video={{ ...media, mediaId: id, url: media.fullUrl, thumbUrl: media.thumbUrl ?? media.previewUrl, kind: 'video', category: 'media', messageId: id, chatId: '', createdAt: '' }} on={here} />;
}

/** One picture or video over everything. */
function Picture({ media, onClose }: { media: MediaAttachment | null; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const open = media !== null;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    box.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, [onClose, open]);
  return createPortal(
    <AnimatePresence>
      {media && (
        <Pop key="picture" away="scale(0.96)" onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-[#080b0a] p-14 text-white">
          <div ref={box} role="dialog" aria-modal="true" aria-label={media.kind === 'video' ? 'Video' : 'Photo'} tabIndex={-1} className="contents">
            {media.kind === 'video' ? (
              <div className="grid h-full w-full place-items-center [container-type:size]">
                <div onClick={(e) => e.stopPropagation()}>
                  <Film media={media} />
                </div>
              </div>
            ) : (
              <img src={media.fullUrl} alt="Photo" draggable={false} onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full object-contain" />
            )}
            <div className="absolute top-2 right-2 flex gap-1">
              <button type="button" aria-label="Save" title="Save" onClick={(e) => { e.stopPropagation(); if (media.fullUrl) saveFile(media.fullUrl, media.fileName ?? (media.kind === 'video' ? 'video.mp4' : 'photo.jpg')); }} className="press flex h-10 w-10 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
                <Download size={20} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button type="button" aria-label="Close (Esc)" title="Close (Esc)" onClick={onClose} className="press flex h-10 w-10 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
                <X size={20} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
        </Pop>
      )}
    </AnimatePresence>,
    document.body,
  );
}
