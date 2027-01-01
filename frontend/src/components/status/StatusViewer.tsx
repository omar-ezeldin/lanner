import { ChevronLeft, ChevronRight, Eye, Pause, Play, SendHorizontal, Trash2, X } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { hasNews, statusTime } from '@/components/status/StatusPage';
import { Avatar } from '@/components/ui/Avatar';
import { Caret } from '@/components/ui/Caret';
import { Swap } from '@/components/ui/Swap';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { Pop } from '@/motion/Pop';
import { SLOW_MO_FACTOR } from '@/motion/springs';
import { soundDelayOf, useLannerStore } from '@/store/useLannerStore';
import { useLatePicture } from '@/lib/useLatePicture';
import type { StatusPerson, StatusPost } from '@/transport';

const LOOK_MS = 6000;
/** Long words need longer: about fourteen letters a second. */
const lookTime = (post: StatusPost) => Math.min(20_000, Math.max(LOOK_MS, 2000 + post.body.length * 70));

/** Letters that can be read on any colour somebody chose. */
export function inkOn(background: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(background.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.3 ? '#111614' : '#ffffff';
}

export const statusTextSize = (text: string) =>
  text.length < 60 ? 'text-[28px] leading-[38px]' : text.length < 180 ? 'text-[21px] leading-[30px]' : 'text-[16px] leading-[24px]';

export function StatusViewer() {
  const watching = useLannerStore((s) => s.watching);
  const known = useLannerStore((s) => watching !== null && s.statuses.some((p) => p.id === watching.personId));
  const refresh = useLannerStore((s) => s.refreshStatuses);
  const setWatching = useLannerStore((s) => s.setWatching);
  // Opened from an answer in a chat: they may not have been loaded yet, or be over
  useEffect(() => {
    if (!watching || known) return;
    let gone = false;
    const over = () => {
      const now = useLannerStore.getState();
      if (gone || !now.watching || now.statuses.some((p) => p.id === now.watching!.personId)) return;
      setWatching(null);
      now.showNotice('This status is over');
    };
    refresh().then(over, over);
    return () => {
      gone = true;
    };
  }, [known, refresh, setWatching, watching]);
  return (
    <AnimatePresence>
      {watching && known && <Viewer key="status" start={watching} />}
    </AnimatePresence>
  );
}

function Viewer({ start }: { start: { personId: string; postId?: string } }) {
  const statuses = useLannerStore((s) => s.statuses);
  const setWatching = useLannerStore((s) => s.setWatching);
  const boxRef = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<Element | null>(null);

  // Who comes after whom is settled at the start: watching moves people in the list
  const [queue] = useState(() => {
    const first = statuses.find((p) => p.id === start.personId)!;
    if (first.id === 'me' || start.postId) return [first.id];
    return statuses.filter((p) => p.id !== 'me' && hasNews(p) === hasNews(first)).map((p) => p.id);
  });
  const firstPost = (p: StatusPerson, wanted?: string) => {
    const at = p.posts.findIndex((post) => (wanted ? post.id === wanted : !post.seen && p.id !== 'me'));
    return p.posts[Math.max(0, at)]!.id;
  };
  const [at, setAt] = useState(() => {
    const p = statuses.find((x) => x.id === start.personId)!;
    return { personId: p.id, postId: firstPost(p, start.postId), way: 1 };
  });
  const person = statuses.find((p) => p.id === at.personId);
  const index = person ? Math.max(0, person.posts.findIndex((p) => p.id === at.postId)) : -1;
  const post = person?.posts[index];

  const close = useCallback(() => setWatching(null), [setWatching]);
  // Taken back or over while it was watched
  useEffect(() => {
    if (!post) close();
  }, [close, post]);

  const step = useCallback(
    (way: 1 | -1) => {
      if (!person) return;
      const next = person.posts[index + way];
      if (next) return setAt({ personId: person.id, postId: next.id, way });
      const people = queue.map((id) => statuses.find((p) => p.id === id)).filter((p) => p !== undefined);
      const other = people[people.findIndex((p) => p.id === person.id) + way];
      if (other) return setAt({ personId: other.id, postId: way === 1 ? firstPost(other) : other.posts.at(-1)!.id, way });
      if (way === 1) close();
    },
    [close, index, person, queue, statuses],
  );
  const hasBefore = index > 0 || queue.indexOf(at.personId) > 0;

  const [ready, setReady] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [held, setHeld] = useState(false);
  const [writing, setWriting] = useState(false);
  const [asking, setAsking] = useState(false);
  // Each post has its own: an answer to one person must not go to the next
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const answer = answers[at.postId] ?? '';
  useEffect(() => setAsking(false), [at.postId]);
  const [sending, setSending] = useState(false);
  const [showViewers, setShowViewers] = useState(false);
  const [away, setAway] = useState(document.hidden);
  useEffect(() => {
    const look = () => setAway(document.hidden);
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  const there = post !== undefined && (ready === post.id || post.kind === 'text');
  const pausing = stopped || held || writing || asking || showViewers || away || answer !== '' || !there;

  // Only what was really on the screen counts as watched
  const postId = post?.id;
  const unseen = post !== undefined && !post.seen && !post.fromMe;
  useEffect(() => {
    if (postId && unseen && there && !away) void useLannerStore.getState().seeStatus(postId).catch(() => {});
  }, [away, postId, there, unseen]);

  // --- How long it stays ---
  const barRef = useRef<HTMLSpanElement>(null);
  const bar = useRef<Animation | null>(null);
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  const isClip = post !== undefined && post.kind !== 'text' && post.kind !== 'image';
  const length = post ? (isClip ? Math.max(1000, post.media?.durationMs ?? post.voiceNote?.durationMs ?? LOOK_MS) : lookTime(post)) : 0;
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el || !postId || typeof el.animate !== 'function') return;
    const slow = useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1;
    const run = el.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: length * (isClip ? 1 : slow), fill: 'both' });
    run.pause();
    // A clip says itself when it ends
    if (!isClip) run.onfinish = () => stepRef.current(1);
    bar.current = run;
    return () => run.cancel();
  }, [isClip, length, postId]);
  useEffect(() => {
    if (pausing) {
      bar.current?.pause();
      mediaRef.current?.pause();
    } else {
      if (bar.current?.playState === 'paused') bar.current.play();
      void mediaRef.current?.play().catch(() => setStopped(true));
    }
  }, [pausing, postId]);

  useEffect(() => {
    cameFrom.current = document.activeElement;
    boxRef.current?.focus({ preventScroll: true });
    return () => {
      const before = cameFrom.current;
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useLannerStore.getState().commandPaletteOpen) return;
      const typing = e.target instanceof HTMLTextAreaElement;
      if (e.key === 'Escape') {
        if (asking) setAsking(false);
        else if (showViewers) setShowViewers(false);
        else if (typing) boxRef.current?.focus({ preventScroll: true });
        else close();
      } else if (typing || asking) return;
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === ' ' && !(e.target as HTMLElement).closest('button')) setStopped((s) => !s);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [asking, close, showViewers, step]);

  if (!person || !post) return null;
  const mine = person.id === 'me';
  const background = post.kind === 'text' ? (post.background ?? '#1f6f54') : '#101513';
  const ink = post.kind === 'text' ? inkOn(background) : '#ffffff';
  const url = post.media?.fullUrl ?? post.voiceNote?.url;
  const round = 'press flex h-10 w-10 shrink-0 items-center justify-center rounded-full outline-none hover:bg-current/10 focus-visible:outline-2 focus-visible:outline-current';

  const send = async () => {
    const text = answer.trim();
    if (!text || sending) return;
    setSending(true);
    const { answerStatus, showNotice } = useLannerStore.getState();
    try {
      await answerStatus(post, text);
      setAnswers((all) => ({ ...all, [post.id]: '' }));
      boxRef.current?.focus({ preventScroll: true });
      showNotice(`Sent to ${person.name}`);
    } catch {
      showNotice('Couldn’t send it. Your answer is still there.');
    } finally {
      setSending(false);
    }
  };
  const takeBack = async () => {
    setAsking(false);
    const { deleteStatus, showNotice } = useLannerStore.getState();
    try {
      if (person.posts.length === 1) close();
      else setAt({ personId: person.id, postId: (person.posts[index + 1] ?? person.posts[index - 1])!.id, way: 1 });
      await deleteStatus(post.id);
      showNotice('Status deleted');
    } catch {
      showNotice('Couldn’t delete it. Try again.');
    }
  };

  return (
    <Pop
      away="scale(0.97)"
      className="fixed inset-0 z-50 bg-[#080b0a] px-3 py-4 text-white"
      style={{ '--c-bg': '#080b0a' } as React.CSSProperties}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={mine ? 'My status' : `Status of ${person.name}`}
        tabIndex={-1}
        className="flex h-full w-full items-center justify-center gap-3 outline-none"
      >
        <button type="button" aria-label="The one before" disabled={!hasBefore} onClick={() => step(-1)} className={cn(round, 'fade disabled:opacity-0 max-[600px]:hidden')}>
          <ChevronLeft size={24} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <div className="flex h-full max-h-[860px] w-full max-w-[460px] flex-col">
          <div
            className="relative min-h-0 flex-1 overflow-hidden rounded-2xl transition-colors duration-200"
            style={{ backgroundColor: background, color: ink }}
          >
            <div
              key={post.id}
              data-status-post={post.id}
              className="status-in absolute inset-0 flex items-center justify-center"
              style={{ '--from': `${at.way * 28}px` } as React.CSSProperties}
              onPointerDown={() => setHeld(true)}
              onPointerUp={() => setHeld(false)}
              onPointerLeave={() => setHeld(false)}
              onPointerCancel={() => setHeld(false)}
            >
              {post.kind === 'text' ? (
                <p {...getBidiProps(post.body)} className={cn('max-h-full overflow-y-auto px-8 py-20 text-center font-semibold break-words whitespace-pre-wrap', statusTextSize(post.body))}>
                  {post.body}
                </p>
              ) : post.kind === 'image' ? (
                <>
                  {!there && post.media?.previewUrl && <img src={post.media.previewUrl} alt="" className="absolute inset-0 h-full w-full object-contain blur-[6px]" />}
                  <img src={url} alt={post.body || 'Photo'} draggable={false} onLoad={() => setReady(post.id)} onError={() => setFailed(post.id)} className={cn('h-full w-full object-contain', failed === post.id && 'invisible')} />
                </>
              ) : (
                <>
                  {!mine && post.kind !== 'video' && <Avatar name={person.name} seed={person.id} url={person.avatarUrl} size={128} />}
                  <video
                    ref={(el) => {
                      mediaRef.current = el;
                    }}
                    src={url}
                    poster={post.media?.thumbUrl}
                    playsInline
                    muted={post.media?.gif}
                    onCanPlay={() => setReady(post.id)}
                    onError={() => setFailed(post.id)}
                    onEnded={() => step(1)}
                    className={cn('h-full w-full object-contain', post.kind !== 'video' && 'absolute h-0 w-0')}
                  />
                  {post.kind === 'video' && !post.media?.gif && <LatePicture of={mediaRef} />}
                </>
              )}
            </div>
            {!there && (
              <p role="status" className="content-in pointer-events-none absolute inset-x-0 top-1/2 mx-auto w-fit rounded-full bg-black/70 px-4 py-2 text-[14px] text-white">
                {failed === post.id ? 'This couldn’t be loaded' : 'Loading'}
              </p>
            )}

            <div className={cn('pointer-events-none absolute inset-x-0 top-0 px-3 pt-3 pb-6', post.kind !== 'text' && 'bg-linear-to-b from-black/60 to-transparent')}>
              <div className="flex gap-1" aria-label={`${index + 1} of ${person.posts.length}`} role="img">
                {person.posts.map((p, i) => (
                  <span key={p.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-current/30">
                    <span
                      key={`${p.id}${i === index ? at.postId : ''}`}
                      ref={i === index ? barRef : undefined}
                      className="block h-full w-full origin-left rounded-full bg-current"
                      style={{ transform: i < index ? 'none' : 'scaleX(0)' }}
                    />
                  </span>
                ))}
              </div>
              <div className="pointer-events-auto mt-2 flex items-center gap-2.5">
                <Avatar name={person.name} seed={person.id} url={person.avatarUrl} size={36} />
                <span className="min-w-0 flex-1">
                  <bdi className="block truncate text-left text-[15px] leading-5 font-semibold">{mine ? 'My status' : person.name}</bdi>
                  <span className="block text-[12px] leading-4 tabular-nums opacity-85">{statusTime(post.createdAt)}</span>
                </span>
                <button type="button" aria-label={stopped ? 'Go on (Space)' : 'Pause (Space)'} onClick={() => setStopped(!stopped)} className={round}>
                  <Swap id={stopped ? 'play' : 'pause'}>
                    {stopped ? <Play size={19} strokeWidth={1.75} aria-hidden="true" /> : <Pause size={19} strokeWidth={1.75} aria-hidden="true" />}
                  </Swap>
                </button>
                {mine && (
                  <button type="button" aria-label="Delete this status" onClick={() => setAsking(true)} className={round}>
                    <Trash2 size={19} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
                <button type="button" aria-label="Close (Esc)" onClick={close} className={round}>
                  <X size={20} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            </div>

            {post.kind !== 'text' && post.body && (
              <p {...getBidiProps(post.body)} className="pointer-events-none absolute inset-x-0 bottom-0 max-h-[40%] overflow-hidden bg-linear-to-t from-black/75 to-transparent px-6 pt-10 pb-5 text-center text-[15px] leading-6 break-words whitespace-pre-wrap">
                {post.body}
              </p>
            )}
            <AnimatePresence>
              {asking && (
                <Pop key="ask" away="translateY(12px)" role="alertdialog" aria-label="Delete this status?" className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-2xl bg-[#1c2320] p-3 ps-4 text-white">
                  <span className="min-w-0 flex-1 text-[14px]">Delete it for everybody?</span>
                  <button type="button" onClick={() => setAsking(false)} className="press h-10 rounded-full px-4 text-[14px] font-semibold hover:bg-white/10">Keep</button>
                  <button type="button" autoFocus onClick={() => void takeBack()} className="press h-10 rounded-full bg-[#f07a6d] px-4 text-[14px] font-semibold text-[#1b0b09]">Delete</button>
                </Pop>
              )}
              {showViewers && (
                <Pop key="viewers" away="translateY(16px)" className="absolute inset-x-3 bottom-3 max-h-[60%] overflow-y-auto rounded-2xl bg-[#1c2320] p-2 text-white">
                  <ul aria-label="Who watched it">
                    {(post.viewers ?? []).map((v) => (
                      <li key={v.id} className="flex h-13 items-center gap-3 px-2">
                        <Avatar name={v.name} seed={v.id} url={v.avatarUrl} size={36} />
                        <bdi className="min-w-0 flex-1 truncate text-left text-[14px]">{v.name}</bdi>
                        <span className="text-[12px] text-white/70 tabular-nums">{statusTime(v.at)}</span>
                      </li>
                    ))}
                  </ul>
                </Pop>
              )}
            </AnimatePresence>
          </div>

          <div className="flex h-[60px] shrink-0 items-end">
            {mine ? (
              <button
                type="button"
                disabled={!post.viewers?.length}
                aria-expanded={showViewers}
                onClick={() => setShowViewers(!showViewers)}
                className="press mx-auto flex h-11 items-center gap-2 rounded-full px-5 text-[14px] text-white/85 tabular-nums outline-none hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white disabled:hover:bg-transparent"
              >
                <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
                {post.viewers?.length ? `Watched by ${post.viewers.length}` : 'Nobody watched it yet'}
              </button>
            ) : (
              <form
                className="flex w-full items-center rounded-full bg-[#1c2320] ps-4 pe-1 focus-within:outline-2 focus-within:outline-[#5fd39a]"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <span className="relative flex min-w-0 flex-1" style={{ '--c-green-text': '#5fd39a' } as React.CSSProperties}>
                  <textarea
                    rows={1}
                    dir="auto"
                    value={answer}
                    aria-label={`Answer ${person.name}`}
                    placeholder={`Answer ${person.name}`}
                    onFocus={() => setWriting(true)}
                    onBlur={() => setWriting(false)}
                    onChange={(e) => setAnswers((all) => ({ ...all, [at.postId]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                    className="h-11 min-w-0 flex-1 resize-none bg-transparent py-[11px] text-[15px] leading-[22px] text-white outline-none placeholder:text-white/60"
                  />
                  <Caret />
                </span>
                <button type="submit" aria-label="Send" disabled={!answer.trim() || sending} className={cn(round, 'fade text-[#5fd39a] disabled:opacity-40')}>
                  <SendHorizontal size={19} strokeWidth={2} aria-hidden="true" />
                </button>
              </form>
            )}
          </div>
        </div>
        <button type="button" aria-label="The next one" onClick={() => step(1)} className={cn(round, 'max-[600px]:hidden')}>
          <ChevronRight size={24} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </Pop>
  );
}

/** Over a video, for headphones that play late. */
function LatePicture({ of }: { of: RefObject<HTMLVideoElement | null> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => useLannerStore.getState().findSpeaker(), []);
  useLatePicture(of, ref, useLannerStore(soundDelayOf));
  return <canvas ref={ref} hidden aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-contain" />;
}
