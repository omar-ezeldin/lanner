import { ImageOff, Play, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Swap } from '@/components/ui/Swap';
import { soundDelayOf, useLannerStore } from '@/store/useLannerStore';
import { formatDuration } from '@/lib/format';
import { pictureFromStart, stickerPicture } from '@/lib/stickerPicture';
import { useVideoRetry } from '@/lib/useVideoRetry';
import { prefersReducedMotion } from '@/motion/springs';
import type { MediaAttachment, MessageRecord, StickerShown } from '@/transport';

/**
 * A GIF: a silent video in a loop. It runs only while it is in view and the
 * window is looked at. With reduced motion it stands still until it is pressed.
 */
export function Gif({ media }: { media: MediaAttachment }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [still, setStill] = useState(prefersReducedMotion);
  const update = useRef(() => {});
  // Its first picture stays while it can't be loaded
  const { onError, onLoaded } = useVideoRetry(ref, media.mimeType, () => update.current());

  useEffect(() => {
    const video = ref.current;
    if (!video || typeof IntersectionObserver === 'undefined') return;
    let inView = false;
    const go = () => {
      if (inView && !still && !document.hidden) video.play().catch(() => {});
      else video.pause();
    };
    const watch = new IntersectionObserver(
      ([entry]) => {
        inView = entry?.isIntersecting ?? false;
        go();
      },
      { threshold: 0.2 },
    );
    update.current = go;
    watch.observe(video);
    document.addEventListener('visibilitychange', go);
    return () => {
      watch.disconnect();
      document.removeEventListener('visibilitychange', go);
    };
  }, [still]);

  return (
    <button
      type="button"
      aria-label={`${still ? 'Play' : 'Pause'} GIF${media.caption ? `: ${media.caption}` : ''}`}
      onClick={() => setStill((s) => !s)}
      className="focus-ring-in relative block w-full overflow-hidden bg-inset"
      style={{ aspectRatio: `${media.width || 4} / ${media.height || 3}`, maxHeight: 420 }}
    >
      <video
        ref={ref}
        src={media.fullUrl}
        poster={media.thumbUrl}
        muted
        loop
        playsInline
        preload="metadata"
        onError={onError}
        onCanPlay={onLoaded}
        className="h-full w-full object-cover"
      />
      <span
        aria-hidden="true"
        className="travel absolute inset-0 m-auto flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-[13px] font-semibold text-white"
        style={{ opacity: still ? 1 : 0, transform: still ? 'none' : 'scale(0.7)' }}
      >
        GIF
      </span>
    </button>
  );
}

/** Only one sticker is heard at a time. */
let quiet: (() => void) | null = null;

export const stickerShown = (message: MessageRecord): StickerShown => ({
  id: message.id,
  url: message.media?.fullUrl ?? message.media?.thumbUrl ?? '',
  label: message.media?.caption || 'Sticker',
  sentBy: message.fromMe ? undefined : message.senderName,
});

/** A press shows it by itself. Its sound has a button of its own: muted in the chat, once when pressed, and the picture begins again with it. */
export function Sticker({ message, media }: { message: MessageRecord; media: MediaAttachment }) {
  const [playing, setPlaying] = useState(false);
  const [missing, setMissing] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [again, setAgain] = useState<string | null>(null);
  useEffect(() => () => void (again && URL.revokeObjectURL(again)), [again]);
  const late = useRef(0);
  const stop = useCallback(() => {
    window.clearTimeout(late.current);
    audio.current?.pause();
    audio.current = null;
    if (quiet === stop) quiet = null;
    setPlaying(false);
  }, []);
  useEffect(() => stop, [stop]);

  const name = `Sticker${media.caption ? `: ${media.caption}` : ''}`;
  const picture = (
    <button
      type="button"
      onClick={() => useLannerStore.getState().setStickerCard(stickerShown(message))}
      aria-label={`${name}. Show its name, or save it`}
      className="press focus-ring-in block rounded-xl"
    >
      {missing ? (
        <span className="flex h-40 w-40 flex-col items-center justify-center gap-2 rounded-xl bg-inset text-[12px] text-ink2">
          <ImageOff size={22} strokeWidth={1.75} aria-hidden="true" />
          Sticker is gone
        </span>
      ) : (
        <img
          src={again ?? stickerPicture(media.fullUrl ?? media.thumbUrl)}
          alt=""
          width={160}
          height={160}
          draggable={false}
          onError={() => setMissing(true)}
          className="travel h-40 w-40 object-contain"
          style={{ transform: playing ? 'scale(1.08)' : 'none' }}
        />
      )}
    </button>
  );
  if (!media.soundUrl) return picture;

  const press = () => {
    if (playing) return stop();
    quiet?.();
    useLannerStore.getState().pauseVoiceNote();
    const sound = new Audio(media.soundUrl);
    audio.current = sound;
    quiet = stop;
    // A voice message and a sticker at once: neither can be heard
    useLannerStore.getState().pauseVoiceNote();
    sound.onended = stop;
    setPlaying(true);
    const failed = () => {
      if (audio.current !== sound) return;
      stop();
      useLannerStore.getState().showNotice('This sound can’t be played');
    };
    sound.preload = 'auto';
    const heard = new Promise<void>((ready, no) => {
      sound.oncanplaythrough = () => ready();
      sound.onerror = no;
    });
    const url = stickerPicture(media.fullUrl ?? media.thumbUrl);
    // Both are ready first, then they begin together; the picture waits for a speaker that is late
    void Promise.all([url ? pictureFromStart(url) : null, heard]).then(async ([picture]) => {
      if (audio.current !== sound) return void (picture && URL.revokeObjectURL(picture));
      await sound.play();
      if (!picture) return;
      if (audio.current !== sound) return URL.revokeObjectURL(picture);
      late.current = window.setTimeout(() => setAgain(picture), soundDelayOf(useLannerStore.getState()));
    }).catch(failed);
  };
  return (
    <span className="relative block">
      {picture}
      <button
        type="button"
        onClick={press}
        aria-label={playing ? 'Mute the sticker' : 'Play the sticker’s sound'}
        title={playing ? 'Mute' : 'Play the sound'}
        className="press focus-ring absolute right-1 bottom-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white"
      >
        <Swap id={playing ? 'on' : 'off'}>
          {playing ? <Volume2 size={16} strokeWidth={2} /> : <VolumeX size={16} strokeWidth={2} />}
        </Swap>
      </button>
    </span>
  );
}

/** What lies on a video's picture until it is opened. */
export function VideoMark({ durationMs }: { durationMs?: number }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="absolute inset-0 m-auto flex h-13 w-13 items-center justify-center rounded-full bg-black/60 text-white"
      >
        {/* A triangle's middle is left of its box's */}
        <Play size={24} fill="currentColor" strokeWidth={1.5} className="translate-x-[2px]" />
      </span>
      {durationMs !== undefined && (
        <span className="absolute bottom-1.5 left-1.5 flex h-[18px] items-center rounded-full bg-black/60 px-1.5 text-[11px] leading-none text-white tabular-nums">
          {formatDuration(durationMs)}
        </span>
      )}
    </>
  );
}
