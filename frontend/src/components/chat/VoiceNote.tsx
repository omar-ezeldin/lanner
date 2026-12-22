import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef } from 'react';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';
import { EXIT, SPRING_SNAPPY, scaleTransitionForSlowMo } from '@/motion/springs';
import { useVoiceProgress } from '@/motion/useVoiceProgress';
import { SpeedWheel } from '@/components/ui/SpeedWheel';
import { useLannerStore, type VoiceSpeed } from '@/store/useLannerStore';

export function resampleWaveform(samples: number[], targetCount = 34): number[] {
  if (!samples || samples.length === 0) {
    return Array.from({ length: targetCount }, (_, i) =>
      0.24 + (Math.sin(i * 0.72) + 1) * 0.36,
    );
  }
  if (samples.length === targetCount) {
    return samples;
  }
  const result: number[] = [];
  for (let i = 0; i < targetCount; i += 1) {
    const srcIdx = Math.floor((i / targetCount) * samples.length);
    const val = samples[Math.min(srcIdx, samples.length - 1)] ?? 0.3;
    result.push(Math.max(0.16, Math.min(1, val)));
  }
  return result;
}

const voiceTime = (ratio: number, durationMs: number) =>
  formatDuration(ratio > 0 ? durationMs * ratio : durationMs);

/** The sound itself, where there is one. The line keeps the time, the sound follows it. */
function useVoiceSound(url: string | undefined, playing: boolean, speed: number, from: number, durationMs: number) {
  const sound = useRef<HTMLAudioElement | null>(null);
  const now = useRef({ speed, from });
  now.current = { speed, from };
  useEffect(() => {
    if (!url || !playing) return;
    const audio = new Audio(url);
    sound.current = audio;
    audio.currentTime = (now.current.from * durationMs) / 1000;
    audio.playbackRate = now.current.speed;
    audio.play()?.catch(() => {});
    return () => {
      audio.pause();
      sound.current = null;
    };
  }, [durationMs, playing, url]);
  useEffect(() => {
    if (sound.current) sound.current.playbackRate = speed;
  }, [speed]);
  // Moved by hand while it plays
  useEffect(() => {
    if (sound.current) sound.current.currentTime = (from * durationMs) / 1000;
  }, [durationMs, from]);
}

interface VoiceNoteProps {
  /** Where the sound is; the demo's own notes have none. */
  soundUrl?: string;
  fromMe: boolean;
  durationMs: number;
  waveformBars: number[];
  isActive: boolean;
  isPlaying: boolean;
  storeProgress: number;
  speed: VoiceSpeed;
  isRtl?: boolean;
  metadata?: React.ReactNode;
  onTogglePlay: () => void;
  onSeek: (ratio: number) => void;
  onCycleSpeed: () => void;
  onFinished: () => void;
  /** Remembers where it stopped. */
  onHold: (ratio: number) => void;
}


/**
 * The layout Omar and Akram picked live: vertical bars, times under them, all as
 * tall as the buttons. Playing moves two transforms per frame and renders nothing.
 */
export function VoiceNote({
  soundUrl,
  fromMe,
  durationMs,
  waveformBars,
  isActive,
  isPlaying,
  storeProgress,
  speed,
  isRtl = false,
  metadata,
  onTogglePlay,
  onSeek,
  onCycleSpeed,
  onFinished,
  onHold,
}: VoiceNoteProps) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);
  const trackRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const draggingRef = useRef(false);

  const onShow = useCallback(
    (ratio: number) => {
      const percent = String(Math.round(ratio * 100));
      const track = trackRef.current;
      if (track && track.getAttribute('aria-valuenow') !== percent) {
        track.setAttribute('aria-valuenow', percent);
      }
      // Only when the text changes: each write lays the text out again
      const label = voiceTime(ratio, durationMs);
      if (timeRef.current && timeRef.current.textContent !== label) {
        timeRef.current.textContent = label;
      }
    },
    [durationMs],
  );
  const { windowRef, barsRef, lineRef, now, moveTo } = useVoiceProgress({
    durationMs,
    playing: isActive && isPlaying,
    saved: isActive ? storeProgress : 0,
    speed,
    onShow,
    onFinished,
  });

  useVoiceSound(soundUrl, isActive && isPlaying, speed, isActive ? storeProgress : 0, durationMs);

  // Scrolled out of the list while it plays: keep the place
  const keepRef = useRef<() => void>(() => {});
  useEffect(() => {
    keepRef.current = () => {
      if (isActive && isPlaying) onHold(now());
    };
  });
  useEffect(() => () => keepRef.current(), []);

  const ratioFromClientX = (clientX: number) => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    moveTo(ratioFromClientX(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    moveTo(ratioFromClientX(e.clientX), false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    onSeek(ratioFromClientX(e.clientX));
  };

  const handlePointerCancel = () => {
    draggingRef.current = false;
  };

  const initialRatio = isActive ? storeProgress : 0;

  const speedButton = (
    <SpeedWheel
      speed={speed}
      onNext={onCycleSpeed}
      className={cn('focus-ring', isActive ? 'bg-green-soft text-green-text' : 'bg-inset text-ink')}
    />
  );

  const playButton = (
        <button
          type="button"
          onClick={() => {
            // Pausing keeps the place
            if (isPlaying) onHold(now());
            onTogglePlay();
          }}
          aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
          className={cn(
            'press',
            'relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full transition-colors',
            'focus-ring',
            fromMe
              ? 'bg-green text-green-ink'
              : 'bg-inset text-ink',
          )}
        >
          <AnimatePresence mode="sync" initial={false}>
            {isPlaying ? (
              <motion.span
                key="pause-icon"
                initial={{ opacity: 0, scale: 0.65 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.65, transition: leave }}
                transition={snappy}
                className="absolute inset-0 flex items-center justify-center"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <rect x="2.25" y="1.75" width="3.25" height="10.5" rx="1" />
                  <rect x="8.5" y="1.75" width="3.25" height="10.5" rx="1" />
                </svg>
              </motion.span>
            ) : (
              <motion.span
                key="play-icon"
                initial={{ opacity: 0, scale: 0.65 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.65, transition: leave }}
                transition={snappy}
                className="absolute inset-0 flex items-center justify-center"
              >
                {/* Pure filled triangle optically centered at geometric centroid */}
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    d="M3.6 1.85 C3.6 1.25 4.26 0.88 4.78 1.2 L12.02 5.75 C12.5 6.05 12.5 6.75 12.02 7.05 L4.78 11.6 C4.26 11.92 3.6 11.55 3.6 10.95 Z"
                    transform="translate(0, 0.6)"
                  />
                </svg>
              </motion.span>
            )}
          </AnimatePresence>
        </button>
  );

  const track = (
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="Seek voice note"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(initialRatio * 100)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              onSeek(now() + 0.05);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              onSeek(now() - 0.05);
            } else if (e.key === 'Home') {
              e.preventDefault();
              onSeek(0);
            } else if (e.key === 'End') {
              e.preventDefault();
              onSeek(1);
            }
          }}
          className="relative flex h-7 min-w-0 flex-1 cursor-pointer touch-none select-none items-center rounded-md focus-ring"
        >
          {/* Base unplayed bars */}
          <div
            aria-hidden="true"
            className="flex h-full w-full items-center gap-[3.5px]"
          >
            {waveformBars.map((amp, idx) => {
              const heightPct = Math.round(
                Math.max(20, Math.min(100, amp * 100)),
              );
              return (
                <span
                  key={idx}
                  className={cn(
                    'flex-1 rounded-full',
                    fromMe ? 'bg-out-meta/40' : 'bg-ink3/45',
                  )}
                  style={{ height: `${heightPct}%` }}
                />
              );
            })}
          </div>

          {/* Played bars, seen through a window that slides over them */}
          <div
            ref={windowRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-[1px]"
          >
          <div
            ref={barsRef}
            className="flex h-full w-full items-center gap-[3.5px]"
          >
            {waveformBars.map((amp, idx) => {
              const heightPct = Math.round(
                Math.max(20, Math.min(100, amp * 100)),
              );
              return (
                <span
                  key={idx}
                  className={cn(
                    'flex-1 rounded-full',
                    fromMe ? 'bg-green-text' : 'bg-ink',
                  )}
                  style={{ height: `${heightPct}%` }}
                />
              );
            })}
          </div>
          </div>

          {/* Slim bubble-matched vertical playhead needle (GPU translate3d only) */}
          <div
            ref={lineRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 inset-y-0.5"
          >
            <span
              className={cn(
                // Firefox puts straight shapes on whole pixels, so the line ticked. Tilted
                // by a hair (0.04 px over its height) it is drawn in between them.
                'fade absolute inset-y-0 left-0 w-[2px] -translate-x-1/2 rotate-[0.1deg] rounded-full',
                !isActive && 'opacity-0',
                fromMe
                  ? 'bg-green-text ring-1 ring-out'
                  : 'bg-ink ring-1 ring-in',
              )}
            />
          </div>
        </div>
  );

  // One time only: how long it is, then how far you are
  return (
    <div dir="ltr" className="flex w-[320px] max-w-full items-center gap-3">
      {playButton}
      {/* Bars and times together are as tall as the buttons, so nothing hangs below */}
      <div className="min-w-0 flex-1">
        <div className="flex">{track}</div>
        <div className={cn('mt-1 flex items-center justify-between', isRtl && 'flex-row-reverse')}>
          <span
            ref={timeRef}
            className={cn(
              'text-[11px] font-semibold leading-none tabular-nums',
              fromMe ? 'text-out-meta' : 'text-ink2',
            )}
          >
            {voiceTime(initialRatio, durationMs)}
          </span>
          {metadata}
        </div>
      </div>
      {speedButton}
    </div>
  );
}

