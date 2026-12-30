import { isTypingTarget } from '@/lib/focus';
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type Ref } from 'react';
import { Ring } from '@/components/chat/OnItsWay';
import { SpeedWheel } from '@/components/ui/SpeedWheel';
import { Swap } from '@/components/ui/Swap';
import { useVideoRetry } from '@/lib/useVideoRetry';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';
import { prefersReducedMotion, SLOW_MO_FACTOR } from '@/motion/springs';
import { comingOf, soundDelayOf, useLannerStore, VOICE_SPEEDS, type VoiceSpeed } from '@/store/useLannerStore';
import { useLatePicture } from '@/lib/useLatePicture';
import type { MediaItem } from '@/transport';

const REST_MS = 2500;
const VOLUME_KEY = 'lanner.video-volume';
const clamp = (n: number) => Math.max(0, Math.min(1, n));

function savedVolume(): number {
  try {
    const saved = Number(localStorage.getItem(VOLUME_KEY) ?? 1);
    return saved > 0 && saved <= 1 ? saved : 1;
  } catch {
    return 1;
  }
}

/** Follows the pointer along a bar until it is let go. */
function dragAlong(e: React.PointerEvent<HTMLElement>, onRatio: (ratio: number) => void, onEnd?: () => void) {
  if (e.button !== 0) return;
  const bar = e.currentTarget;
  bar.setPointerCapture(e.pointerId);
  const at = (ev: { clientX: number }) => {
    const box = bar.getBoundingClientRect();
    onRatio(clamp((ev.clientX - box.left) / box.width));
  };
  const end = () => {
    bar.removeEventListener('pointermove', at);
    bar.removeEventListener('pointerup', end);
    bar.removeEventListener('pointercancel', end);
    onEnd?.();
  };
  at(e);
  bar.addEventListener('pointermove', at);
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}

interface VideoPlayerProps {
  video: MediaItem;
  /** In front, and not on its way out. */
  on: boolean;
  frameRef?: Ref<HTMLDivElement>;
}

/**
 * Waiting for a photo or a video to come: the chat's ring that closes with how far it is, or the same
 * ring turning while that isn't known. At 100 the file is here and what is left is the player's.
 */
export function Waiting({ messageId, what }: { messageId: string; what: 'photo' | 'video' }) {
  const at = useLannerStore((s) => comingOf(s, messageId));
  return (
    <span className="grid h-15 w-15 place-items-center rounded-full bg-[#1b211f] text-white">
      {typeof at === 'number' && at < 100 ? (
        <Ring id={messageId} way="in" size={56} className="far-light" />
      ) : (
        <span role="status" className="grid place-items-center">
          <span
            aria-hidden="true"
            className="far-ring far-light animate-spin motion-reduce:animate-none"
            style={{ '--done': 25, width: 56, height: 56 } as CSSProperties}
          >
            <i />
            <i />
          </span>
          <span className="sr-only">Loading the {what}</span>
        </span>
      )}
    </span>
  );
}

/** A video with our own controls. They go away while it plays and nobody moves. */
export function VideoPlayer({ video: item, on, frameRef }: VideoPlayerProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const loadedRef = useRef<HTMLSpanElement>(null);
  const knobRef = useRef<HTMLSpanElement>(null);
  const lateRef = useRef<HTMLCanvasElement>(null);
  /** Where the hand holds the bar; null when it doesn't. */
  const held = useRef<number | null>(null);

  const [playing, setPlaying] = useState(true);
  const [second, setSecond] = useState(0);
  const [length, setLength] = useState((item.durationMs ?? 0) / 1000);
  const [speed, setSpeed] = useState<VoiceSpeed>(1);
  const [volume, setVolume] = useState(savedVolume);
  const [muted, setMuted] = useState(false);
  const [waiting, setWaiting] = useState(false);
  /** Paused by hand: loading it again doesn't start it. */
  const rests = useRef(false);
  const start = useCallback(() => {
    const video = ref.current;
    if (!video) return;
    rests.current = false;
    useLannerStore.getState().findSpeaker();
    video.play()?.catch((e: DOMException) => {
      // Only when the browser forbids it. A failed load is tried again.
      if (e.name === 'NotAllowedError') setPlaying(false);
    });
  }, []);
  const { failed, onError, onLoaded, retry } = useVideoRetry(ref, item.mimeType, () => {
    if (on && !rests.current) start();
  });
  const [full, setFull] = useState(false);
  const [awake, setAwake] = useState(true);
  const gif = Boolean(item.gif);
  const delay = useLannerStore(soundDelayOf);
  useLatePicture(ref, lateRef, gif || !on ? 0 : delay);
  const shown = awake || !playing || failed !== false;
  const waitShown = waiting && playing;

  const toggle = useCallback(() => {
    const video = ref.current;
    if (!video) return;
    if (video.paused) {
      useLannerStore.getState().pauseVoiceNote();
      start();
    } else {
      rests.current = true;
      video.pause();
    }
  }, [start]);

  // Only the one in front plays, and not over a voice message
  useEffect(() => {
    const video = ref.current;
    if (!on || !video) return;
    useLannerStore.getState().pauseVoiceNote();
    start();
    return () => {
      video.pause();
      if (document.fullscreenElement === boxRef.current && boxRef.current) void document.exitFullscreen();
    };
  }, [on, start]);

  // A sharper file took its place while somebody watches: a new address starts from nothing, and says so to nobody
  const at = useRef(0);
  const from = useRef(item.url);
  const speedNow = useRef(speed);
  speedNow.current = speed;
  useEffect(() => {
    const video = ref.current;
    if (!video || from.current === item.url) return;
    from.current = item.url;
    const back = at.current;
    const go = () => {
      if (back > 0) video.currentTime = back;
      video.playbackRate = speedNow.current;
    };
    video.addEventListener('loadedmetadata', go, { once: true });
    if (on && !rests.current) start();
    return () => video.removeEventListener('loadedmetadata', go);
  }, [item.url, on, start]);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.volume = volume;
    video.muted = gif || muted;
    video.playbackRate = speed;
  }, [gif, muted, speed, volume]);

  // The controls rest when nothing has moved for a while
  const timer = useRef(0);
  const wake = useCallback(() => {
    setAwake(true);
    clearTimeout(timer.current);
    const rest = () => {
      const controls = controlsRef.current;
      if (held.current !== null || controls?.matches(':hover') || controls?.querySelector(':focus-visible')) {
        timer.current = window.setTimeout(rest, REST_MS);
      } else setAwake(false);
    };
    timer.current = window.setTimeout(rest, REST_MS);
  }, []);
  useEffect(() => {
    if (on) wake();
    return () => clearTimeout(timer.current);
  }, [on, playing, wake]);

  /**
   * The bar follows the video every frame. The video tells its time in steps, so
   * between two of them it is worked out; a jump glides there.
   */
  useEffect(() => {
    if (!on || gif) return;
    let frame = 0;
    let before = performance.now();
    let told = { at: 0, when: before };
    let seen = -1;
    const still = prefersReducedMotion();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const video = ref.current;
      const all = video && Number.isFinite(video.duration) ? video.duration : (item.durationMs ?? 0) / 1000;
      if (!video || !(all > 0)) return;
      const running = !video.paused && !video.seeking && video.readyState > 2;
      let time = running ? told.at + ((now - told.when) / 1000) * video.playbackRate : video.currentTime;
      const off = video.currentTime - time;
      // A little off is made up for unseen, a jump is taken as it is
      if (!running || Math.abs(off) > 0.4) time = video.currentTime;
      else time += off * 0.04;
      told = { at: time, when: now };
      const to = held.current ?? clamp(time / all);
      const slow = useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1;
      const gap = to - seen;
      if (seen < 0 || still || held.current !== null || Math.abs(gap) < 0.002) seen = to;
      else seen += gap * (1 - Math.exp(-(now - before) / (45 * slow)));
      before = now;
      const at = `${seen * 100}%`;
      if (knobRef.current) knobRef.current.style.transform = `translate3d(${at}, 0, 0)`;
      if (fillRef.current) fillRef.current.style.transform = `translate3d(${(seen - 1) * 100}%, 0, 0)`;
      setSecond(Math.floor(to * all));
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [gif, item.durationMs, on]);

  const seek = (seconds: number) => {
    const video = ref.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration, seconds));
    wake();
  };
  const louder = (to: number) => {
    const next = Math.round(clamp(to) * 100) / 100;
    setMuted(next === 0);
    if (next === 0) return;
    setVolume(next);
    try {
      localStorage.setItem(VOLUME_KEY, String(next));
    } catch {
      // Private window: the volume starts at full next time
    }
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else boxRef.current?.requestFullscreen?.().catch(() => {});
  };
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === boxRef.current && boxRef.current !== null);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    if (!on || gif) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.closest('[role="menu"]') || isTypingTarget(target)) return;
      const time = ref.current?.currentTime ?? 0;
      if (e.code === 'Space') {
        // A button in focus is pressed by it
        if (target.closest('button, a, [data-caption]')) return;
        toggle();
      } else if (e.code === 'KeyK') toggle();
      else if (e.code === 'KeyJ') seek(time - 10);
      else if (e.code === 'KeyL') seek(time + 10);
      else if (e.code === 'KeyM') setMuted((m) => !m);
      else if (e.code === 'KeyF') fullscreen();
      else return;
      e.preventDefault();
      e.stopPropagation();
      wake();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  const width = item.width || 16;
  const height = item.height || 9;
  const heard = muted ? 0 : volume;
  const button =
    'press flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white outline-none hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white';
  const bar = 'group relative flex h-9 cursor-pointer touch-none items-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-white';

  return (
    <div
      ref={(el) => {
        boxRef.current = el;
        if (typeof frameRef === 'function') frameRef(el);
        else if (frameRef) frameRef.current = el;
      }}
      dir="ltr"
      data-video
      onPointerMove={wake}
      className={cn('relative overflow-hidden rounded-lg bg-black select-none', full && 'rounded-none', !shown && 'cursor-none')}
      style={{ width: `min(100cqw, 1100px, 100cqh * ${width / height})`, aspectRatio: `${width} / ${height}` }}
    >
      <video
        ref={ref}
        src={item.url}
        poster={item.thumbUrl}
        loop={gif}
        muted={gif}
        playsInline
        preload={on ? 'auto' : 'none'}
        aria-label={item.caption ?? (gif ? 'GIF' : 'Video')}
        onClick={toggle}
        onDoubleClick={gif ? undefined : fullscreen}
        onTimeUpdate={(e) => {
          if (e.currentTarget.currentTime > 0) at.current = e.currentTarget.currentTime;
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          if (held.current === null) setPlaying(false);
        }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => {
          setWaiting(false);
          onLoaded();
        }}
        onError={() => {
          setWaiting(true);
          onError();
        }}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration);
        }}
        onProgress={(e) => {
          const { buffered, duration } = e.currentTarget;
          if (buffered.length && duration > 0 && loadedRef.current) {
            loadedRef.current.style.transform = `translateX(${(buffered.end(buffered.length - 1) / duration - 1) * 100}%)`;
          }
        }}
        className="h-full w-full object-contain"
      />
      <canvas ref={lateRef} hidden aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-contain" />

      {failed ? (
        <div role="alert" className="content-in absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/70 px-6 text-center text-[15px]">
          {failed === 'type'
            ? 'This kind of video can’t be played here. You can save it with the arrow at the top.'
            : 'The video didn’t load. Check your connection.'}
          {failed === 'load' && (
            <button
              type="button"
              onClick={retry}
              className="press focus-ring h-10 rounded-full bg-white px-5 text-[14px] font-semibold text-black"
            >
              Try again
            </button>
          )}
        </div>
      ) : (
        <>
          <span
            aria-hidden="true"
            className="travel pointer-events-none absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full bg-black/60"
            style={{ opacity: playing ? 0 : 1, transform: playing ? 'scale(0.6)' : 'none' }}
          >
            <Play size={28} fill="currentColor" strokeWidth={1.5} className="translate-x-[2px]" />
          </span>
          {!gif && (
            <span
              className="pointer-events-none absolute inset-0 m-auto h-15 w-15"
              // Only a wait that lasts is shown. It goes at once: never together with the play mark
              style={{ opacity: waitShown ? 1 : 0, transition: waitShown ? 'opacity 150ms ease 400ms' : 'none' }}
            >
              {waitShown && <Waiting messageId={item.messageId} what="video" />}
            </span>
          )}
        </>
      )}

      {!gif && !failed && (
        <div
          ref={controlsRef}
          onFocus={wake}
          className="travel absolute inset-x-0 bottom-0 bg-linear-to-t from-black/75 to-transparent px-3 pt-10 pb-2 text-[13px]"
          style={{ opacity: shown ? 1 : 0, transform: shown ? 'none' : 'translateY(8px)' }}
        >
          <div
            role="slider"
            tabIndex={0}
            aria-label="Place in the video"
            aria-valuemin={0}
            aria-valuemax={Math.round(length)}
            aria-valuenow={second}
            aria-valuetext={`${formatDuration(second * 1000)} of ${formatDuration(length * 1000)}`}
            onKeyDown={(e) => {
              const time = ref.current?.currentTime ?? 0;
              if (e.key === 'ArrowLeft') seek(time - 5);
              else if (e.key === 'ArrowRight') seek(time + 5);
              else if (e.key === 'Home') seek(0);
              else if (e.key === 'End') seek(length);
              else return;
              e.preventDefault();
            }}
            onPointerDown={(e) => {
              const video = ref.current;
              if (!video || !(length > 0)) return;
              const was = !video.paused;
              held.current = 0;
              video.pause();
              dragAlong(
                e,
                (ratio) => {
                  held.current = ratio;
                  // One picture at a time: the next is asked for when the last is there
                  if (!video.seeking) video.currentTime = ratio * length;
                },
                () => {
                  video.currentTime = (held.current ?? 0) * length;
                  held.current = null;
                  if (was) video.play().catch(() => setPlaying(false));
                  wake();
                },
              );
            }}
            className={cn(bar, 'h-6 w-full')}
          >
            <span className="absolute inset-x-0 h-1 overflow-hidden rounded-full bg-white/25">
              <span ref={loadedRef} className="absolute inset-0 bg-white/25" style={{ transform: 'translateX(-100%)' }} />
              <span ref={fillRef} className="absolute inset-0 bg-[#25cf72]" style={{ transform: 'translateX(-100%)' }} />
            </span>
            <span ref={knobRef} className="pointer-events-none absolute inset-0 flex items-center">
              <span className="travel -ms-[7px] h-3.5 w-3.5 scale-75 rounded-full bg-white group-hover:scale-100 group-active:scale-125" />
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button type="button" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={toggle} className={button}>
              <Swap id={playing ? 'pause' : 'play'}>
                {playing ? (
                  <Pause size={20} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                ) : (
                  <Play size={20} fill="currentColor" strokeWidth={0} className="translate-x-px" aria-hidden="true" />
                )}
              </Swap>
            </button>
            <button type="button" aria-label={heard === 0 ? 'Sound on' : 'Sound off'} title={heard === 0 ? 'Sound on (M)' : 'Sound off (M)'} onClick={() => setMuted((m) => !m)} className={button}>
              <Swap id={heard === 0 ? 'off' : 'on'}>
                {heard === 0 ? (
                  <VolumeX size={20} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Volume2 size={20} strokeWidth={1.75} aria-hidden="true" />
                )}
              </Swap>
            </button>
            <div
              role="slider"
              tabIndex={0}
              aria-label="Volume"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(heard * 100)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') louder(heard - 0.1);
                else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') louder(heard + 0.1);
                else return;
                e.preventDefault();
              }}
              onPointerDown={(e) => dragAlong(e, louder)}
              className={cn(bar, 'w-16 max-[560px]:hidden')}
            >
              <span className="absolute inset-x-0 h-1 overflow-hidden rounded-full bg-white/25">
                <span className="absolute inset-0 bg-white" style={{ transform: `translateX(${(heard - 1) * 100}%)` }} />
              </span>
              <span className="pointer-events-none absolute inset-0 flex items-center" style={{ transform: `translateX(${heard * 100}%)` }}>
                <span className="-ms-1.5 h-3 w-3 rounded-full bg-white" />
              </span>
            </div>
            <span className="ms-3 flex-1 whitespace-nowrap tabular-nums">
              {formatDuration(second * 1000)}
              <span className="text-white/70"> / {formatDuration(length * 1000)}</span>
            </span>
            <SpeedWheel
              speed={speed}
              onNext={() => setSpeed(VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(speed) + 1) % VOICE_SPEEDS.length]!)}
              className="text-[13px] outline-none hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"
            />
            <button type="button" aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen (F)' : 'Full screen (F)'} onClick={fullscreen} className={button}>
              <Swap id={full ? 'less' : 'more'}>
                {full ? (
                  <Minimize size={19} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Maximize size={19} strokeWidth={1.75} aria-hidden="true" />
                )}
              </Swap>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
