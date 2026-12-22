import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef } from 'react';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';
import { EXIT, SPRING_SNAPPY, scaleTransitionForSlowMo } from '@/motion/springs';
import { useLannerStore, VOICE_SPEEDS, type VoiceSpeed } from '@/store/useLannerStore';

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

interface VoiceNoteProps {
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
}

/** From one speed to the next: close enough that the button is never empty, far enough that only one shows. */
const SPEED_STEP = 22;

/**
 * The layout Omar and Akram picked live: vertical bars, times under them, all as
 * tall as the buttons. Playing moves two transforms per frame and renders nothing.
 */
export function VoiceNote({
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
}: VoiceNoteProps) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);
  const trackRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const playedRef = useRef<HTMLDivElement>(null);
  const playedBarsRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef(isActive ? storeProgress : 0);
  const draggingRef = useRef(false);

  const applyProgressToDom = useCallback(
    (ratio: number) => {
      const clamped = Math.max(0, Math.min(1, ratio));
      progressRef.current = clamped;
      const track = trackRef.current;
      if (track) {
        const percent = String(Math.round(clamped * 100));
        if (track.getAttribute('aria-valuenow') !== percent) {
          track.setAttribute('aria-valuenow', percent);
        }
      }
      // The played bars show through a window that slides over them: the window
      // moves one way and its content the other, so the bars stand still
      const rest = (1 - clamped) * 100;
      if (playedRef.current) {
        playedRef.current.style.transform = `translate3d(${-rest}%, 0, 0)`;
      }
      if (playedBarsRef.current) {
        playedBarsRef.current.style.transform = `translate3d(${rest}%, 0, 0)`;
      }
      if (playheadRef.current) {
        playheadRef.current.style.transform = `translate3d(${clamped * 100}%, 0, 0)`;
      }
      if (timeRef.current) {
        const label = voiceTime(clamped, durationMs);
        // Once a second, not every frame: each write lays the text out again
        if (timeRef.current.textContent !== label) {
          timeRef.current.textContent = label;
        }
      }
    },
    [durationMs],
  );

  // Keep DOM refs aligned when inactive or after external seek/reset
  useEffect(() => {
    if (!isPlaying && !draggingRef.current) {
      applyProgressToDom(isActive ? storeProgress : 0);
    } else if (isActive && !draggingRef.current) {
      applyProgressToDom(storeProgress);
    }
  }, [applyProgressToDom, isActive, isPlaying, storeProgress]);

  // Smooth 60fps playback animation driven by performance.now()
  useEffect(() => {
    if (!isPlaying || !isActive) return;

    let rafId = 0;
    let lastTs = performance.now();
    const safeDuration = Math.max(1000, durationMs);

    const tick = (now: number) => {
      const dt = Math.max(0, now - lastTs);
      lastTs = now;
      if (!draggingRef.current) {
        const next = progressRef.current + (dt * speed) / safeDuration;
        if (next >= 1) {
          applyProgressToDom(0);
          onFinished();
          return;
        }
        applyProgressToDom(next);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [applyProgressToDom, durationMs, isActive, isPlaying, onFinished, speed]);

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
    const ratio = ratioFromClientX(e.clientX);
    applyProgressToDom(ratio);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const ratio = ratioFromClientX(e.clientX);
    applyProgressToDom(ratio);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const ratio = ratioFromClientX(e.clientX);
    applyProgressToDom(ratio);
    onSeek(ratio);
  };

  const handlePointerCancel = () => {
    draggingRef.current = false;
  };

  const initialRatio = isActive ? storeProgress : 0;

  const speedButton = (
    <button
      type="button"
      onClick={onCycleSpeed}
      aria-label={`Change playback speed, currently ${speed}x`}
      className={cn(
        'press focus-ring flex h-8 w-10 shrink-0 flex-col overflow-hidden rounded-full text-[12px] font-semibold leading-none tabular-nums',
        isActive ? 'bg-green-soft text-green-text' : 'bg-inset text-ink',
      )}
    >
      {/* A wheel with all three on it. It rolls up, and from the last one back down;
          a second press halfway goes on from where it is. */}
      <span
        aria-hidden="true"
        className="wheel block pt-[5px]"
        style={{ transform: `translateY(${VOICE_SPEEDS.indexOf(speed) * -SPEED_STEP}px)` }}
      >
        {VOICE_SPEEDS.map((s) => (
          <span
            key={s}
            style={{ height: SPEED_STEP }}
            className="flex items-center justify-center"
          >
            {s}×
          </span>
        ))}
      </span>
    </button>
  );

  const playButton = (
        <button
          type="button"
          onClick={onTogglePlay}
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
              onSeek(progressRef.current + 0.05);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              onSeek(progressRef.current - 0.05);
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
            ref={playedRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
            style={{ transform: `translate3d(${(initialRatio - 1) * 100}%, 0, 0)` }}
          >
          <div
            ref={playedBarsRef}
            className="flex h-full w-full items-center gap-[3.5px]"
            style={{ transform: `translate3d(${(1 - initialRatio) * 100}%, 0, 0)` }}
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
          {isActive && (
            <div
              ref={playheadRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0.5 inset-x-0"
              style={{ transform: `translate3d(${initialRatio * 100}%, 0, 0)` }}
            >
              <span
                className={cn(
                  'absolute inset-y-0 left-0 w-[2px] -translate-x-1/2 rounded-full',
                  fromMe
                    ? 'bg-green-text ring-1 ring-out'
                    : 'bg-ink ring-1 ring-in',
                )}
              />
            </div>
          )}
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

