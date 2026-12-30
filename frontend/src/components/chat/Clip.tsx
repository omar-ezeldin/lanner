import { ImageOff, Play, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Swap } from '@/components/ui/Swap';
import { soundDelayOf, useLannerStore } from '@/store/useLannerStore';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';
import { hearOnly, heardOut } from '@/lib/oneSound';
import { pictureFromStart, stickerPicture } from '@/lib/stickerPicture';
import { useStickerPicture } from '@/lib/useStickerPicture';
import { Focus, type Way } from '@/components/chat/OnItsWay';
import { fillsItsSquare } from '@/lib/wholePicture';
import { Still } from '@/components/ui/Still';
import { useLatePicture } from '@/lib/useLatePicture';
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

export const stickerShown = (message: MessageRecord): StickerShown => ({
  id: message.id,
  url: message.media?.fullUrl ?? message.media?.thumbUrl ?? '',
  label: message.media?.caption || 'Sticker',
  sentBy: message.fromMe ? undefined : message.senderName,
});

/** A press shows it by itself. Its sound has a button of its own: muted in the chat, once when pressed, and the picture begins again with it. */
export function Sticker({ message, media }: { message: MessageRecord; media: MediaAttachment }) {
  const [playing, setPlaying] = useState(false);
  const connected = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId)?.connectionState === 'connected');
  const { src, missing, onError } = useStickerPicture(media.fullUrl ?? media.thumbUrl, connected);
  // Made from a video: WhatsApp shows it in a circle, without the corners
  const [round, setRound] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [again, setAgain] = useState<string | null>(null);
  useEffect(() => () => void (again && URL.revokeObjectURL(again)), [again]);
  const late = useRef(0);
  const stop = useCallback(() => {
    window.clearTimeout(late.current);
    audio.current?.pause();
    audio.current = null;
    heardOut(stop);
    setPlaying(false);
  }, []);
  useEffect(() => stop, [stop]);

  const name = `Sticker${media.caption ? `: ${media.caption}` : ''}`;
  const picture = (
    <button
      type="button"
      onClick={() => useLannerStore.getState().setStickerCard(stickerShown(message))}
      aria-label={`${name}. Show its name, or save it`}
      data-circle={round || undefined}
      className={cn('press focus-ring-in block', round ? 'sticker-round overflow-hidden rounded-full' : 'rounded-xl')}
    >
      {missing ? (
        <span className="flex h-40 w-40 flex-col items-center justify-center gap-2 rounded-xl bg-inset text-[12px] text-ink2">
          <ImageOff size={22} strokeWidth={1.75} aria-hidden="true" />
          {missing === 'gone' ? 'Sticker is gone' : 'Sticker isn’t here yet'}
        </span>
      ) : (
        <img
          src={again ?? src}
          alt=""
          width={160}
          height={160}
          draggable={false}
          onError={onError}
          onLoad={(e) => media.soundUrl && !again && setRound(fillsItsSquare(e.currentTarget))}
          className="travel h-40 w-40 object-contain"
          style={{ transform: playing ? 'scale(1.08)' : 'none' }}
        />
      )}
    </button>
  );
  if (!media.soundUrl) return picture;

  const press = () => {
    if (playing) return stop();
    hearOnly(stop);
    const sound = new Audio(media.soundUrl);
    audio.current = sound;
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

/**
 * A video note: a circle that plays right here, with its sound. The ring round it says how far it is, and a second
 * press lets it stand. Nothing is loaded before the first press.
 */
export function RoundVideo({ message, media, way }: { message: MessageRecord; media: MediaAttachment; way: Way }) {
  const ref = useRef<HTMLVideoElement>(null);
  const late = useRef<HTMLCanvasElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const [opened, setOpened] = useState(false);
  const [playing, setPlaying] = useState(false);
  // It has moved from its first picture
  const [begun, setBegun] = useState(false);
  const wanted = useRef(false);
  const voicePlays = useLannerStore((s) => s.voicePlayback.isPlaying);
  useLatePicture(ref, late, useLannerStore(soundDelayOf));

  const stop = useCallback(() => {
    wanted.current = false;
    ref.current?.pause();
    heardOut(stop);
    setPlaying(false);
  }, []);
  const start = useCallback(() => {
    const video = ref.current;
    if (!video || !wanted.current) return;
    video.play().catch((e: DOMException) => e.name === 'NotAllowedError' && stop());
  }, [stop]);
  const { failed, onError, onLoaded, retry } = useVideoRetry(ref, media.mimeType, start);

  useEffect(() => stop, [stop]);
  // One thing is heard at a time
  useEffect(() => {
    if (voicePlays) stop();
  }, [voicePlays, stop]);
  useEffect(() => {
    if (!failed) return;
    stop();
    useLannerStore.getState().showNotice(failed === 'type' ? 'Lanner can’t play this kind of video' : 'The video couldn’t be loaded. Press it to try again.');
  }, [failed, stop]);
  // The first press put the video there
  useEffect(() => {
    if (opened) start();
  }, [opened, start]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const video = ref.current;
      if (video?.duration) ring.current?.style.setProperty('--done', String((video.currentTime / video.duration) * 100));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const press = () => {
    if (wanted.current) return stop();
    hearOnly(stop);
    const { pauseVoiceNote, findSpeaker } = useLannerStore.getState();
    pauseVoiceNote();
    findSpeaker();
    wanted.current = true;
    setPlaying(true);
    if (failed) retry();
    else if (opened) start();
    else setOpened(true);
  };
  const ended = () => {
    stop();
    setBegun(false);
    if (ref.current) ref.current.currentTime = 0;
    if (late.current) late.current.hidden = true;
    ring.current?.style.setProperty('--done', '0');
  };

  return (
    <button
      type="button"
      data-round=""
      onClick={press}
      aria-label={`${playing ? 'Pause' : 'Play'} the video note${media.durationMs ? `, ${formatDuration(media.durationMs)}` : ''}`}
      className="press focus-ring relative block h-60 w-60 max-w-full rounded-full"
    >
      <span ref={ring} aria-hidden="true" className="far-ring round-ring pointer-events-none !absolute inset-0">
        <i />
        <i />
      </span>
      {/* Some phones paint the corners black, up to the very edge of the circle */}
      <span className="absolute inset-[6px] overflow-hidden rounded-full bg-inset">
        <span className="absolute inset-0 scale-[1.03]">
          <Still kind="video" thumbUrl={media.thumbUrl} url={media.fullUrl} previewUrl={media.previewUrl} sizeBytes={media.sizeBytes} />
          {opened && (
            <video
              ref={ref}
              src={media.fullUrl}
              playsInline
              preload="auto"
              onError={onError}
              onCanPlay={onLoaded}
              onPlaying={() => setBegun(true)}
              onEnded={ended}
              className={cn('fade absolute inset-0 h-full w-full object-cover', !begun && 'opacity-0')}
            />
          )}
          <canvas ref={late} hidden aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
        </span>
        <span
          aria-hidden="true"
          className="travel absolute inset-0 m-auto flex h-13 w-13 items-center justify-center rounded-full bg-black/60 text-white"
          style={{ opacity: playing ? 0 : 1, transform: playing ? 'scale(0.7)' : 'none' }}
        >
          <Play size={24} fill="currentColor" strokeWidth={1.5} className="translate-x-[2px]" />
        </span>
        <Focus id={message.id} way={way} picture={media.thumbUrl} />
      </span>
    </button>
  );
}
