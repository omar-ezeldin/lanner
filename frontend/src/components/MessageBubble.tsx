import {
  AlertCircle,
  Ban,
  Check,
  CheckCheck,
  Clock,
  Copy,
  CornerUpLeft,
  FileText,
  Pencil,
  Star,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatMessageTime,
} from '@/lib/format';
import {
  EXIT,
  SLOW_MO_FACTOR,
  SPRING_BOUNCE,
  SPRING_FLUID,
  SPRING_SNAPPY,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { usePopPresence } from '@/motion/usePopPresence';
import { useLannerStore, type VoiceSpeed } from '@/store/useLannerStore';
import type { MessageRecord, Reaction } from '@/transport';

export type ClusterPosition = 'single' | 'first' | 'middle' | 'last';

const TOOLBAR_HOVER_DELAY_MS = 60;
const QUICK_REACTIONS = ['👍', '❤️', '🔥'] as const;
const INLINE_TOKEN_REGEX =
  /(`[^`]+`|https?:\/\/[^\s<>)"']+|\b\d+(?:\.\d+)?[×x](?![\p{L}\p{N}]))/gu;

const GROUP_SENDER_TONES_DARK = [
  '#E09076',
  '#D9B06C',
  '#6BC29C',
  '#B09BC4',
  '#D69A7E',
  '#6CB5BE',
] as const;

const GROUP_SENDER_TONES_LIGHT = [
  '#9C4A32',
  '#8C6322',
  '#2E6E54',
  '#5D4A70',
  '#8A4E36',
  '#266068',
] as const;

function getSenderNameColor(seed: string, isDark: boolean): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const palette = isDark ? GROUP_SENDER_TONES_DARK : GROUP_SENDER_TONES_LIGHT;
  return palette[hash % palette.length];
}

function getBubbleRadiusClass(
  fromMe: boolean,
  position: ClusterPosition,
): string {
  if (fromMe) {
    switch (position) {
      case 'single':
        return 'rounded-2xl rounded-br-[4px]';
      case 'first':
        return 'rounded-2xl rounded-br-[6px]';
      case 'middle':
        return 'rounded-2xl rounded-r-[6px]';
      case 'last':
        return 'rounded-2xl rounded-tr-[6px] rounded-br-[4px]';
    }
  }
  switch (position) {
    case 'single':
      return 'rounded-2xl rounded-bl-[4px]';
    case 'first':
      return 'rounded-2xl rounded-bl-[6px]';
    case 'middle':
      return 'rounded-2xl rounded-l-[6px]';
    case 'last':
      return 'rounded-2xl rounded-tl-[6px] rounded-bl-[4px]';
  }
}

function renderBidiTextTokens(text: string): React.ReactNode {
  const parts = text.split(INLINE_TOKEN_REGEX);
  if (parts.length === 1) {
    return text;
  }
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          dir="ltr"
          style={{ unicodeBidi: 'isolate' }}
          className="rounded-[5px] bg-quote-inset px-1.5 py-0.5 font-mono text-[12.5px] text-primary"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noreferrer noopener"
          dir="ltr"
          style={{ unicodeBidi: 'isolate' }}
          className="text-accent-text underline decoration-accent/40 underline-offset-2 transition-colors hover:decoration-accent"
        >
          {part}
        </a>
      );
    }
    if (/^\d+(?:\.\d+)?[×x]$/u.test(part)) {
      return (
        <bdi key={idx} dir="ltr" className="tabular-nums">
          {part}
        </bdi>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function resampleWaveform(samples: number[], targetCount = 34): number[] {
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

function groupReactions(reactions: Reaction[]) {
  const map = new Map<
    string,
    { emoji: string; count: number; fromMe: boolean }
  >();
  for (const r of reactions) {
    const existing = map.get(r.emoji);
    if (existing) {
      existing.count += 1;
      if (r.fromMe) existing.fromMe = true;
    } else {
      map.set(r.emoji, { emoji: r.emoji, count: 1, fromMe: r.fromMe });
    }
  }
  return Array.from(map.values());
}

function formatArabicPollMeta(multiSelect: boolean, totalVotes: number): string {
  const modeLabel = multiSelect ? 'خيارات متعددة' : 'اختيار واحد';
  if (totalVotes === 0) return `${modeLabel} · لا أصوات`;
  if (totalVotes === 1) return `${modeLabel} · صوت واحد`;
  if (totalVotes === 2) return `${modeLabel} · صوتان`;
  if (totalVotes <= 10) return `${modeLabel} · ${totalVotes} أصوات`;
  return `${modeLabel} · ${totalVotes} صوتاً`;
}

function BubbleTail({ fromMe }: { fromMe: boolean }) {
  const fill = fromMe ? 'var(--color-bubble-out)' : 'var(--color-bubble-in)';
  const stroke = fromMe
    ? 'var(--color-bubble-out-border)'
    : 'var(--color-hairline)';

  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      className={cn(
        'bubble-tail pointer-events-none absolute -bottom-px h-4 w-4 select-none',
        fromMe ? '-right-[7px]' : '-left-[7px] -scale-x-100',
      )}
    >
      {/* x 9 to 10 is the bubble's own border. The first path hides it and the
          corner, the second carries the outline round the tail. */}
      <path
        d="M0 0 H9.5 V5 C9.5 9.6 11.3 12.8 14.6 14.5 C15.3 14.9 15.1 15.5 14.4 15.5 H0 Z"
        fill={fill}
        stroke={fill}
      />
      <path
        d="M9.5 0 V5 C9.5 9.6 11.3 12.8 14.6 14.5 C15.3 14.9 15.1 15.5 14.4 15.5 H0"
        fill="none"
        stroke={stroke}
      />
    </svg>
  );
}

function DeliveryStatusIcon({
  status,
  fromMe,
}: {
  status: MessageRecord['status'];
  fromMe: boolean;
}) {
  const mutedTone = fromMe ? 'text-bubble-out-meta' : 'text-muted';
  switch (status) {
    case 'sending':
      return (
        <span className="inline-flex items-center">
          <Clock
            size={12}
            strokeWidth={1.65}
            aria-hidden="true"
            className={mutedTone}
          />
          <span className="sr-only">Sending</span>
        </span>
      );
    case 'sent':
      return (
        <span className="inline-flex items-center">
          <Check
            size={13}
            strokeWidth={1.65}
            aria-hidden="true"
            className={mutedTone}
          />
          <span className="sr-only">Sent</span>
        </span>
      );
    case 'delivered':
      return (
        <span className="inline-flex items-center">
          <CheckCheck
            size={13}
            strokeWidth={1.65}
            aria-hidden="true"
            className={mutedTone}
          />
          <span className="sr-only">Delivered</span>
        </span>
      );
    case 'read':
      return (
        <span className="inline-flex items-center">
          <CheckCheck
            size={13}
            strokeWidth={1.65}
            aria-hidden="true"
            className="text-accent-text"
          />
          <span className="sr-only">Read</span>
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center">
          <AlertCircle
            size={13}
            strokeWidth={1.65}
            aria-hidden="true"
            className="text-danger"
          />
          <span className="sr-only">Delivery failed</span>
        </span>
      );
  }
}

interface VoiceNoteCardProps {
  messageId: string;
  fromMe: boolean;
  durationMs: number;
  waveformBars: number[];
  isActive: boolean;
  isPlaying: boolean;
  storeProgress: number;
  speed: VoiceSpeed;
  isRtl?: boolean;
  metadata?: React.ReactNode;
  snappy: ReturnType<typeof scaleTransitionForSlowMo>;
  onTogglePlay: () => void;
  onSeek: (ratio: number) => void;
  onCycleSpeed: () => void;
  onFinished: () => void;
}

/**
 * Bespoke Crafted Warm Minimal editorial voice-note player.
 * Drives 60fps continuous sweep via requestAnimationFrame + CSS custom property
 * (--vn-progress) directly on DOM refs — zero 10Hz Zustand snapping ticks.
 */
function VoiceNoteCard({
  fromMe,
  durationMs,
  waveformBars,
  isActive,
  isPlaying,
  storeProgress,
  speed,
  isRtl = false,
  metadata,
  snappy,
  onTogglePlay,
  onSeek,
  onCycleSpeed,
  onFinished,
}: VoiceNoteCardProps) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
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
        const label =
          clamped > 0
            ? `${formatDuration(durationMs * clamped)} / ${formatDuration(durationMs)}`
            : formatDuration(durationMs);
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
        'relative inline-flex h-[22px] min-w-[34px] items-center justify-center overflow-hidden rounded-md px-1.5 text-[11px] font-semibold leading-none tabular-nums transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
        isActive
          ? 'bg-accent-soft text-accent-text'
          : 'bg-quote-inset text-primary hover:bg-surface-hover',
      )}
    >
      <AnimatePresence mode="sync" initial={false}>
        <motion.span
          key={speed}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6, transition: leave }}
          transition={snappy}
          className="inline-block"
        >
          {speed}×
        </motion.span>
      </AnimatePresence>
    </button>
  );

  const durationLabel = (
    <span ref={timeRef} className="leading-none">
      {isActive && initialRatio > 0
        ? `${formatDuration(durationMs * initialRatio)} / ${formatDuration(durationMs)}`
        : formatDuration(durationMs)}
    </span>
  );

  return (
    <div
      dir="ltr"
      className="flex min-w-[264px] max-w-[336px] flex-col gap-1.5 px-0.5 py-0.5"
    >
      {/* Row 1: Sculpted tactile Play / Pause squircle + full-width waveform */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
          className={cn(
            'press',
            'relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[14px] transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright focus-visible:ring-offset-1 focus-visible:ring-offset-canvas',
            fromMe
              ? 'bg-accent-solid text-[#ffffff] hover:opacity-95'
              : 'bg-surface-active text-primary hover:bg-surface-elevated',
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

        {/* Single accessible role="slider" waveform with dual-layer 60fps clip-path sweep */}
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
          className="relative flex h-8 min-w-0 flex-1 cursor-pointer touch-none select-none items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
        >
          {/* Base unplayed bars */}
          <div
            aria-hidden="true"
            className="flex h-full w-full items-center gap-[2.5px]"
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
                    fromMe ? 'bg-bubble-out-meta/35' : 'bg-muted/35',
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
            className="flex h-full w-full items-center gap-[2.5px]"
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
                    fromMe ? 'bg-accent-text' : 'bg-primary',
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
                    ? 'bg-accent-text ring-1 ring-bubble-out'
                    : 'bg-primary ring-1 ring-bubble-in',
                )}
              />
            </div>
          )}
        </div>
      </div>

      {/* Row 2: duration · speed toggle · timestamp all on one shared baseline */}
      <div
        className={cn(
          'flex items-center justify-between gap-2 text-[11px] leading-none tabular-nums',
          fromMe ? 'text-bubble-out-meta' : 'text-secondary',
        )}
      >
        {isRtl && metadata ? (
          <>
            <div className="flex items-center gap-2">
              {metadata}
              {speedButton}
            </div>
            {durationLabel}
          </>
        ) : (
          <>
            {durationLabel}
            <div className="flex items-center gap-2">
              {speedButton}
              {metadata}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface MessageToolbarProps {
  message: MessageRecord;
}

/**
 * Quick actions beside one message. Mounted only while that message is hovered
 * or focused: building it for every row was the largest cost while scrolling.
 * It comes out from the bubble's side and goes back there.
 */
function MessageToolbar({ message }: MessageToolbarProps) {
  const toggleReaction = useLannerStore((s) => s.toggleReaction);
  const starMessage = useLannerStore((s) => s.starMessage);
  const deleteMessage = useLannerStore((s) => s.deleteMessage);
  const setComposerMode = useLannerStore((s) => s.setComposerMode);
  const slowMo = useLannerStore((s) => s.slowMo);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const { ref } = usePopPresence<HTMLDivElement>(
    `translateX(${message.fromMe ? 6 : -6}px)`,
  );

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Message actions"
      style={
        {
          '--slow': slowMo ? SLOW_MO_FACTOR : 1,
        } as React.CSSProperties
      }
      className={cn(
        'absolute bottom-full z-30 pb-1.5 @[620px]:inset-y-0 @[620px]:bottom-auto @[620px]:flex @[620px]:items-center @[620px]:pb-0',
        message.fromMe
          ? 'right-0 @[620px]:left-auto @[620px]:right-full @[620px]:pe-2'
          : 'left-0 @[620px]:right-auto @[620px]:left-full @[620px]:ps-2',
      )}
    >
      <div className="flex items-center gap-0.5 rounded-lg border border-hairline-strong bg-surface-elevated p-0.5">
        {QUICK_REACTIONS.map((emoji, idx) => (
          <button
            key={emoji}
            type="button"
            style={{ '--i': idx } as React.CSSProperties}
            onClick={() =>
              void toggleReaction(message.chatId, message.id, emoji)
            }
            aria-label={`React with ${emoji}`}
            className="toolbar-emoji flex h-7 w-7 items-center justify-center rounded-md text-[14px] transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
          >
            {emoji}
          </button>
        ))}

        <span
          className="mx-0.5 h-3.5 w-px bg-hairline-strong"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={() => setComposerMode('reply', message)}
          aria-label="Reply to message"
          title="Reply"
          className="flex h-7 w-7 items-center justify-center rounded-md text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
        >
          <CornerUpLeft size={14} strokeWidth={1.65} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() =>
            void starMessage(message.chatId, message.id, !message.isStarred)
          }
          aria-label={
            message.isStarred ? 'Unstar message' : 'Star message'
          }
          title={message.isStarred ? 'Unstar' : 'Star'}
          className={cn(
            'flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
            message.isStarred
              ? 'text-ochre'
              : 'text-secondary hover:text-primary',
          )}
        >
          <Star
            size={14}
            strokeWidth={1.65}
            fill={message.isStarred ? 'currentColor' : 'none'}
            aria-hidden="true"
          />
        </button>

        {message.fromMe && message.kind === 'text' && (
          <button
            type="button"
            onClick={() => setComposerMode('edit', message)}
            aria-label="Edit message"
            title="Edit"
            className="flex h-7 w-7 items-center justify-center rounded-md text-secondary transition-colors hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
          >
            <Pencil size={14} strokeWidth={1.65} aria-hidden="true" />
          </button>
        )}

        {message.fromMe && (
          <button
            type="button"
            onClick={() => {
              if (!confirmingDelete) {
                setConfirmingDelete(true);
              } else {
                setConfirmingDelete(false);
                void deleteMessage(message.chatId, message.id, 'everyone');
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && confirmingDelete) {
                e.preventDefault();
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
                setConfirmingDelete(false);
              }
            }}
            aria-label={
              confirmingDelete
                ? 'Confirm delete message'
                : 'Delete message'
            }
            title={confirmingDelete ? 'Click again to delete' : 'Delete'}
            className={cn(
              'flex h-7 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
              confirmingDelete
                ? 'bg-danger/15 px-2 text-[11px] font-semibold text-danger hover:bg-danger/25'
                : 'w-7 text-secondary hover:bg-surface-hover hover:text-danger',
            )}
          >
            {confirmingDelete ? (
              <span>Delete?</span>
            ) : (
              <Trash2 size={14} strokeWidth={1.65} aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}

interface MessageContextMenuProps {
  message: MessageRecord;
  x: number;
  y: number;
  /** The pointer, seen from the menu's corner. */
  origin: string;
  onClose: () => void;
}

/** Right-click menu. Grows from the pointer and shrinks back into it. */
function MessageContextMenu({
  message,
  x,
  y,
  origin,
  onClose,
}: MessageContextMenuProps) {
  const toggleReaction = useLannerStore((s) => s.toggleReaction);
  const starMessage = useLannerStore((s) => s.starMessage);
  const deleteMessage = useLannerStore((s) => s.deleteMessage);
  const setComposerMode = useLannerStore((s) => s.setComposerMode);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { ref: menuRef, isPresent } = usePopPresence<HTMLDivElement>('scale(0.94)');

  // Close on Escape or a press outside
  useEffect(() => {
    if (!isPresent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      onClose();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isPresent, menuRef, onClose]);

  const copyText = () => {
    const textToCopy = message.body || message.media?.caption || '';
    if (textToCopy && typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(textToCopy).catch(() => {});
    }
    onClose();
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Message context menu"
      style={{ left: x, top: y, transformOrigin: origin }}
      className="fixed z-50 w-[204px] overflow-hidden rounded-xl border border-hairline-strong bg-surface-elevated p-1.5"
    >
      <div className="mb-1 flex items-center justify-around border-b border-hairline pb-1.5">
        {QUICK_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            role="menuitem"
            onClick={() => {
              void toggleReaction(message.chatId, message.id, emoji);
              onClose();
            }}
            aria-label={`React with ${emoji}`}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[16px] transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
          >
            {emoji}
          </button>
        ))}
      </div>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          setComposerMode('reply', message);
          onClose();
        }}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-[12.5px] text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
      >
        <CornerUpLeft
          size={14}
          strokeWidth={1.65}
          aria-hidden="true"
          className="text-secondary"
        />
        <span>Reply</span>
      </button>

      {message.fromMe && message.kind === 'text' && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setComposerMode('edit', message);
            onClose();
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-[12.5px] text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
        >
          <Pencil
            size={14}
            strokeWidth={1.65}
            aria-hidden="true"
            className="text-secondary"
          />
          <span>Edit</span>
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void starMessage(
            message.chatId,
            message.id,
            !message.isStarred,
          );
          onClose();
        }}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-[12.5px] text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
      >
        <Star
          size={14}
          strokeWidth={1.65}
          fill={message.isStarred ? 'currentColor' : 'none'}
          aria-hidden="true"
          className={
            message.isStarred ? 'text-ochre' : 'text-secondary'
          }
        />
        <span>{message.isStarred ? 'Unstar' : 'Star'}</span>
      </button>

      {Boolean(message.body || message.media?.caption) && (
        <button
          type="button"
          role="menuitem"
          onClick={copyText}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-[12.5px] text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
        >
          <Copy
            size={14}
            strokeWidth={1.65}
            aria-hidden="true"
            className="text-secondary"
          />
          <span>Copy text</span>
        </button>
      )}

      {message.fromMe && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            if (!confirmDelete) {
              setConfirmDelete(true);
            } else {
              onClose();
              void deleteMessage(
                message.chatId,
                message.id,
                'everyone',
              );
            }
          }}
          className={cn(
            'mt-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
            confirmDelete
              ? 'bg-danger/15 font-semibold text-danger'
              : 'text-danger hover:bg-danger/10',
          )}
        >
          <Trash2
            size={14}
            strokeWidth={1.65}
            aria-hidden="true"
          />
          <span>
            {confirmDelete ? 'Confirm delete' : 'Delete'}
          </span>
        </button>
      )}
    </div>,
    document.body,
  );
}

/** Only a message being acted on pays for a star that can animate out. */
function StarPresence({ live, children }: { live: boolean; children: React.ReactNode }) {
  return live ? (
    <AnimatePresence initial={false}>{children}</AnimatePresence>
  ) : (
    children
  );
}

interface MessageBubbleProps {
  message: MessageRecord;
  isGroup: boolean;
  clusterPosition: ClusterPosition;
  quotedMessage?: MessageRecord | null;
  highlighted?: boolean;
  animateEntrance?: boolean;
  onEntranceComplete?: (messageId: string) => void;
  onJumpToMessage?: (messageId: string) => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  origin: string;
}

export const MessageBubble = memo(function MessageBubble({
  message,
  isGroup,
  clusterPosition,
  quotedMessage,
  highlighted = false,
  animateEntrance = false,
  onEntranceComplete,
  onJumpToMessage,
}: MessageBubbleProps) {
  const theme = useLannerStore((s) => s.theme);
  const slowMo = useLannerStore((s) => s.slowMo);

  // Plain values for THIS message: another note playing must not re-render it
  const isVoiceActive = useLannerStore(
    (s) => s.voicePlayback.activeMessageId === message.id,
  );
  const isVoicePlaying = useLannerStore(
    (s) =>
      s.voicePlayback.activeMessageId === message.id &&
      s.voicePlayback.isPlaying,
  );
  const voiceProgress = useLannerStore((s) =>
    s.voicePlayback.activeMessageId === message.id
      ? s.voicePlayback.progress
      : 0,
  );
  const displayedVoiceSpeed = useLannerStore((s) =>
    s.voicePlayback.activeMessageId === message.id ? s.voicePlayback.speed : 1,
  );

  const toggleReaction = useLannerStore((s) => s.toggleReaction);
  const votePoll = useLannerStore((s) => s.votePoll);
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);
  const toggleVoicePlayback = useLannerStore((s) => s.toggleVoicePlayback);
  const playVoiceNote = useLannerStore((s) => s.playVoiceNote);
  const pauseVoiceNote = useLannerStore((s) => s.pauseVoiceNote);
  const seekVoiceNote = useLannerStore((s) => s.seekVoiceNote);
  const cycleVoiceSpeed = useLannerStore((s) => s.cycleVoiceSpeed);

  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);
  const fluid = scaleTransitionForSlowMo(SPRING_FLUID, slowMo);
  const bounce = scaleTransitionForSlowMo(SPRING_BOUNCE, slowMo);

  const [toolbarOpen, setToolbarOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  // Most messages are never pointed at; those that are keep what lets their
  // toolbar, menu and star leave as they came
  const actedRef = useRef(false);
  if (toolbarOpen || contextMenu) actedRef.current = true;
  const hasActed = actedRef.current;

  // A short wait, so messages passing under a resting pointer while the list
  // scrolls never build a toolbar
  const hoverTimerRef = useRef<number | null>(null);
  const cancelHover = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);
  useEffect(() => cancelHover, [cancelHover]);

  const groupedReactions = useMemo(
    () => groupReactions(message.reactions),
    [message.reactions],
  );

  const waveformBars = useMemo(
    () =>
      message.voiceNote ? resampleWaveform(message.voiceNote.waveform, 34) : [],
    [message.voiceNote],
  );

  // System messages
  if (message.kind === 'system') {
    return (
      <div className="flex justify-center py-2">
        <span className="rounded-full border border-hairline bg-surface px-3 py-1 text-[12.5px] leading-none text-secondary">
          {message.body}
        </span>
      </div>
    );
  }

  const showSenderName =
    isGroup &&
    !message.fromMe &&
    (clusterPosition === 'single' || clusterPosition === 'first') &&
    Boolean(message.senderName);

  const hasTail = clusterPosition === 'single' || clusterPosition === 'last';

  const bodyBidi = getBidiProps(message.body);
  const isArabicBody = bodyBidi.dir === 'rtl';

  const showCaptionText =
    !message.deleted &&
    Boolean(message.body.trim()) &&
    message.kind !== 'poll';

  const hasInsetMedia =
    !message.deleted &&
    Boolean(
      quotedMessage ||
        message.media?.kind === 'image' ||
        message.media?.kind === 'document',
    );

  const quotePreviewText = quotedMessage
    ? quotedMessage.deleted
      ? 'Message deleted'
      : quotedMessage.body.trim() ||
        (quotedMessage.kind === 'image'
          ? 'Photo'
          : quotedMessage.kind === 'voice'
            ? 'Voice note'
            : quotedMessage.kind === 'poll'
              ? quotedMessage.poll?.question || 'Poll'
              : 'Attachment')
    : null;

  const quotePreviewBidi = quotePreviewText
    ? getBidiProps(quotePreviewText)
    : null;
  const senderBidi = message.senderName
    ? getBidiProps(message.senderName)
    : null;
  const pollBidi = message.poll ? getBidiProps(message.poll.question) : null;
  const isRtlPoll = pollBidi?.dir === 'rtl';
  const isRtlVoiceNote =
    Boolean(message.voiceNote) &&
    (isArabicBody ||
      senderBidi?.dir === 'rtl' ||
      quotePreviewBidi?.dir === 'rtl' ||
      message.dir === 'rtl');
  const hasInlineVoiceMeta = Boolean(
    message.voiceNote && !showCaptionText && !message.deleted,
  );

  const bubbleRadius = getBubbleRadiusClass(message.fromMe, clusterPosition);
  const metaToneClass = message.fromMe ? 'text-bubble-out-meta' : 'text-muted';

  const handleVoiceSeek = (ratio: number) => {
    const clamped = Math.max(0, Math.min(1, ratio));
    if (!isVoiceActive) {
      playVoiceNote(message.id);
    }
    seekVoiceNote(clamped);
  };

  const handleVoiceFinished = () => {
    seekVoiceNote(0);
    pauseVoiceNote();
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLElement>) => {
    if (message.deleted) return;
    e.preventDefault();
    const menuWidth = 204;
    const menuHeight = 250;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const x = Math.max(8, Math.min(e.clientX, vw - menuWidth - 8));
    const y = Math.max(8, Math.min(e.clientY, vh - menuHeight - 8));
    cancelHover();
    setToolbarOpen(false);
    setContextMenu({ x, y, origin: `${e.clientX - x}px ${e.clientY - y}px` });
  };

  const metadataCluster = (
    <span
      dir="ltr"
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-[11px] leading-none tabular-nums',
        metaToneClass,
      )}
    >
      <StarPresence live={hasActed}>
        {message.isStarred && !message.deleted && (
          <motion.span
            key="star"
            initial={hasActed ? { opacity: 0, scale: 0.4 } : false}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.4, transition: leave }}
            transition={bounce}
            className="inline-flex items-center text-ochre"
          >
            <Star
              size={11}
              strokeWidth={1.65}
              fill="currentColor"
              aria-hidden="true"
            />
            <span className="sr-only">Starred</span>
          </motion.span>
        )}
      </StarPresence>
      {message.editedAt && !message.deleted && (
        <span className={cn('text-[11px]', metaToneClass)}>edited</span>
      )}
      <time dateTime={message.createdAt}>
        {formatMessageTime(message.createdAt)}
      </time>
      {message.fromMe && !message.deleted && (
        <DeliveryStatusIcon status={message.status} fromMe={message.fromMe} />
      )}
    </span>
  );

  return (
    <div
      onAnimationEnd={(e) => {
        if (animateEntrance && e.target === e.currentTarget) {
          onEntranceComplete?.(message.id);
        }
      }}
      data-message-id={message.id}
      style={
        animateEntrance && slowMo
          ? ({ '--slow': SLOW_MO_FACTOR } as React.CSSProperties)
          : undefined
      }
      onMouseEnter={() => {
        cancelHover();
        hoverTimerRef.current = window.setTimeout(
          () => setToolbarOpen(true),
          TOOLBAR_HOVER_DELAY_MS,
        );
      }}
      onMouseLeave={() => {
        cancelHover();
        setToolbarOpen(false);
      }}
      onFocus={() => setToolbarOpen(true)}
      onBlur={(e: React.FocusEvent<HTMLDivElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setToolbarOpen(false);
        }
      }}
      className={cn(
        'group relative flex w-full flex-col',
        message.fromMe ? 'items-end' : 'items-start',
        animateEntrance && 'message-arrive',
        animateEntrance && (message.fromMe ? 'origin-bottom-right' : 'origin-bottom-left'),
      )}
    >
      {/* Message Bubble Wrapper (relative anchor for side-floating toolbar) */}
      <div
        className={cn(
          'relative flex items-center',
          message.media?.kind === 'image' && !message.deleted
            ? 'max-w-[min(400px,76%)]'
            : 'max-w-[min(560px,76%)]',
        )}
      >
        {/* Message Bubble Surface */}
        <article
          tabIndex={message.deleted ? undefined : 0}
          onContextMenu={handleContextMenu}
          className={cn(
            'relative min-w-[92px] border transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
            hasInsetMedia ? 'p-1.5' : 'px-3.5 py-2',
            bubbleRadius,
            message.fromMe
              ? 'border-bubble-out-border bg-bubble-out'
              : 'border-hairline bg-bubble-in shadow-[inset_0_1px_0_var(--color-bubble-in-specular)]',
            highlighted && 'bubble-lit',
          )}
        >
          {/* Subtle crafted SVG corner tail on single / last bubble in cluster */}
          {hasTail && <BubbleTail fromMe={message.fromMe} />}

          {/* Group sender name */}
          {showSenderName && message.senderName && senderBidi && (
            <p
              {...senderBidi}
              className={cn(
                'mb-1 text-[12.5px] font-semibold',
                hasInsetMedia && 'px-2 pt-1',
                senderBidi.dir === 'rtl' ? 'leading-[1.45]' : 'leading-[1.25]',
              )}
              style={{
                color: getSenderNameColor(
                  message.senderId || message.senderName,
                  theme === 'obsidian',
                ),
              }}
            >
              {message.senderName}
            </p>
          )}

          {/* Quoted Reply Inset — symmetrical p-1.5 framing around nested rounded-[10px] card */}
          {!message.deleted &&
            quotedMessage &&
            quotePreviewText &&
            quotePreviewBidi && (
              <button
                type="button"
                onClick={() => onJumpToMessage?.(quotedMessage.id)}
                aria-label={`Jump to quoted message from ${
                  quotedMessage.fromMe
                    ? 'you'
                    : quotedMessage.senderName || 'contact'
                }`}
                className="mb-1 flex w-full flex-col gap-0.5 rounded-[10px] bg-quote-inset px-2.5 py-1.5 text-start transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
              >
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-accent-text">
                  <CornerUpLeft
                    size={12}
                    strokeWidth={1.65}
                    aria-hidden="true"
                    className="shrink-0"
                  />
                  <span className="truncate leading-[1.4]">
                    <bdi
                      {...getBidiProps(
                        quotedMessage.fromMe
                          ? 'You'
                          : quotedMessage.senderName || 'Contact',
                      )}
                    >
                      {quotedMessage.fromMe
                        ? 'You'
                        : quotedMessage.senderName || 'Contact'}
                    </bdi>
                  </span>
                </span>
                <span
                  {...quotePreviewBidi}
                  className={cn(
                    'line-clamp-1 text-[12.5px] text-secondary',
                    quotePreviewBidi.dir === 'rtl'
                      ? 'leading-[1.5]'
                      : 'leading-[1.35]',
                  )}
                >
                  {quotePreviewText}
                </span>
              </button>
            )}

          {/* Deleted Tombstone (compact inline metadata) */}
          {message.deleted ? (
            <div className="flex items-center justify-between gap-3 py-0.5">
              <p className="inline-flex items-center gap-1.5 text-[12.5px] italic text-muted">
                <Ban size={13} strokeWidth={1.65} aria-hidden="true" />
                <span>This message was deleted</span>
              </p>
              {metadataCluster}
            </div>
          ) : (
            <>
              {/* Image Media (symmetrical p-1.5 outer framing -> rounded-[10px] inner) */}
              {message.media && message.media.kind === 'image' && (
                <div className={cn(showCaptionText && 'mb-1')}>
                  <button
                    type="button"
                    onClick={() => setLightboxMediaId(message.media!.mediaId)}
                    aria-label={`Open image ${
                      message.media.caption ||
                      message.media.fileName ||
                      'preview'
                    }`}
                    className="block w-full overflow-hidden rounded-[10px] border border-hairline bg-canvas text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
                  >
                    <img
                      src={message.media.fullUrl ?? message.media.thumbUrl}
                      width={message.media.width ?? 640}
                      height={message.media.height ?? 400}
                      alt={
                        message.media.caption ||
                        message.media.fileName ||
                        'Shared image'
                      }
                      loading="lazy"
                      className="block max-h-[300px] w-full min-w-[220px] object-cover transition-transform duration-200 hover:scale-[1.015]"
                    />
                  </button>
                </div>
              )}

              {/* Document Media */}
              {message.media && message.media.kind === 'document' && (
                <div
                  className={cn(
                    'flex items-center gap-2.5 rounded-[10px] bg-quote-inset px-2.5 py-2',
                    showCaptionText && 'mb-1',
                  )}
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-accent-text">
                    <FileText size={17} strokeWidth={1.65} aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-normal text-primary">
                      {message.media.fileName || 'Document'}
                    </p>
                    <p className="text-[11px] text-muted tabular-nums">
                      {formatBytes(message.media.sizeBytes)}
                    </p>
                  </div>
                </div>
              )}

              {/* Bespoke 60fps Voice Note Card */}
              {message.voiceNote && (
                <VoiceNoteCard
                  messageId={message.id}
                  fromMe={message.fromMe}
                  durationMs={message.voiceNote.durationMs}
                  waveformBars={waveformBars}
                  isActive={isVoiceActive}
                  isPlaying={isVoicePlaying}
                  storeProgress={voiceProgress}
                  speed={displayedVoiceSpeed}
                  isRtl={isRtlVoiceNote}
                  metadata={hasInlineVoiceMeta ? metadataCluster : undefined}
                  snappy={snappy}
                  onTogglePlay={() => toggleVoicePlayback(message.id)}
                  onSeek={handleVoiceSeek}
                  onCycleSpeed={() => {
                    if (!isVoiceActive) {
                      playVoiceNote(message.id);
                    }
                    cycleVoiceSpeed();
                  }}
                  onFinished={handleVoiceFinished}
                />
              )}

              {/* Poll — borderless tinted tracks + localized Arabic metadata */}
              {message.poll && pollBidi && (
                <div
                  dir={pollBidi.dir}
                  lang={pollBidi.lang}
                  className="min-w-[248px] max-w-[356px] py-0.5"
                >
                  <p
                    className={cn(
                      'text-[14px] font-semibold text-primary',
                      isRtlPoll ? 'leading-[1.55]' : 'leading-[1.4]',
                    )}
                  >
                    {message.poll.question}
                  </p>
                  <p
                    className={cn(
                      'mt-0.5 text-[11px] text-secondary tabular-nums',
                      isRtlPoll ? 'text-right' : 'text-left',
                    )}
                  >
                    {isRtlPoll
                      ? formatArabicPollMeta(
                          message.poll.multiSelect,
                          message.poll.totalVotes,
                        )
                      : `${
                          message.poll.multiSelect
                            ? 'Select one or more'
                            : 'Select one'
                        } · ${formatCount(message.poll.totalVotes)} ${
                          message.poll.totalVotes === 1 ? 'vote' : 'votes'
                        }`}
                  </p>

                  <div className="mt-2.5 space-y-1.5">
                    {message.poll.options.map((opt) => {
                      const optBidi = getBidiProps(opt.label);
                      const pct =
                        message.poll!.totalVotes > 0
                          ? Math.round(
                              (opt.voterIds.length / message.poll!.totalVotes) *
                                100,
                            )
                          : 0;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          dir={pollBidi.dir}
                          onClick={() =>
                            void votePoll(message.chatId, message.id, opt.id)
                          }
                          aria-pressed={opt.votedByMe}
                          className={cn(
                            'relative flex w-full items-center justify-between gap-2.5 overflow-hidden rounded-[10px] px-2.5 py-2 text-start transition-colors',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                            opt.votedByMe
                              ? 'bg-accent-soft/55'
                              : 'bg-quote-inset hover:bg-surface-hover',
                          )}
                        >
                          <motion.span
                            aria-hidden="true"
                            initial={false}
                            animate={{ scaleX: pct / 100 }}
                            transition={fluid}
                            style={{
                              transformOrigin: isRtlPoll
                                ? 'right center'
                                : 'left center',
                            }}
                            className="pointer-events-none absolute inset-0 bg-accent-soft"
                          />

                          <span className="relative z-10 flex min-w-0 items-center gap-2">
                            <span
                              aria-hidden="true"
                              className={cn(
                                'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                                opt.votedByMe
                                  ? 'border-accent-solid bg-accent-solid text-[#ffffff]'
                                  : 'border-hairline-strong',
                              )}
                            >
                              {opt.votedByMe && (
                                <Check size={10} strokeWidth={1.65} />
                              )}
                            </span>
                            <span
                              {...optBidi}
                              className={cn(
                                'truncate text-[12.5px] font-normal text-primary',
                                optBidi.dir === 'rtl'
                                  ? 'leading-[1.5]'
                                  : 'leading-[1.4]',
                              )}
                            >
                              {opt.label}
                            </span>
                          </span>

                          <span
                            dir="ltr"
                            className="relative z-10 shrink-0 text-[11px] font-semibold text-secondary tabular-nums"
                          >
                            {pct}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Message Text Body */}
              {showCaptionText &&
                (
                  <p
                    {...bodyBidi}
                    className={cn(
                      'flow-root whitespace-pre-wrap break-words text-primary',
                      hasInsetMedia && 'px-2 pt-1.5 pb-0.5',
                      isArabicBody
                        ? 'font-arabic text-[14.5px] leading-[1.65]'
                        : 'text-[14px] leading-[1.5]',
                    )}
                  >
                    {renderBidiTextTokens(message.body)}
                    {/* A float after the text sits on the last line if it fits there */}
                    <span
                      className={cn(
                        'float-end ms-2.5 flex select-none',
                        isArabicBody ? 'mt-[9px]' : 'mt-[7px]',
                      )}
                    >
                      {metadataCluster}
                    </span>
                  </p>
                )}
            </>
          )}

          {/* Metadata Footer — logical end for RTL/LTR, inner cluster strictly LTR */}
          {!message.deleted && !showCaptionText && !hasInlineVoiceMeta && (
            <div
              className={cn(
                'mt-1 flex items-center',
                hasInsetMedia && (showCaptionText ? 'px-2 pb-1' : 'px-1.5 pb-0.5'),
                isArabicBody || isRtlPoll || isRtlVoiceNote
                  ? 'justify-start'
                  : 'justify-end',
              )}
            >
              {metadataCluster}
            </div>
          )}
        </article>

        {/* After the bubble in the DOM, so Tab goes from the message to its actions */}
        {hasActed && (
          <AnimatePresence>
            {toolbarOpen && !contextMenu && !message.deleted && (
              <MessageToolbar key="toolbar" message={message} />
            )}
          </AnimatePresence>
        )}
      </div>

      {/* Reactions Row (no layout prop inside virtualized rows — prevents scroll warping) */}
      {!message.deleted && groupedReactions.length > 0 && (
        <div
          className={cn(
            // Hangs on the bubble's lower edge, clear of the tail and the time
            'relative -mt-1.5 flex flex-wrap items-center gap-1 px-3',
            message.fromMe ? 'justify-end' : 'justify-start',
          )}
        >
          <AnimatePresence initial={false}>
            {groupedReactions.map((item) => (
              <motion.button
                key={item.emoji}
                type="button"
                initial={{ opacity: 0, scale: 0.78 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.78, transition: leave }}
                whileTap={{ scale: 0.9 }}
                transition={bounce}
                onClick={() =>
                  void toggleReaction(message.chatId, message.id, item.emoji)
                }
                aria-pressed={item.fromMe}
                aria-label={`Toggle ${item.emoji} reaction, ${item.count}`}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded-full border px-1.5 text-[12.5px] ring-2 ring-canvas transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright',
                  item.fromMe
                    ? 'border-accent/45 bg-bubble-out text-primary'
                    : 'border-hairline bg-surface text-secondary hover:border-hairline-strong hover:text-primary',
                )}
              >
                <span className="leading-none">{item.emoji}</span>
                {item.count > 1 && (
                  <span className="text-[11px] font-semibold leading-none tabular-nums">
                    {formatCount(item.count)}
                  </span>
                )}
              </motion.button>
            ))}
          </AnimatePresence>
        </div>
      )}

      {hasActed && (
        <AnimatePresence>
          {contextMenu && (
            <MessageContextMenu
              key="menu"
              message={message}
              x={contextMenu.x}
              y={contextMenu.y}
              origin={contextMenu.origin}
              onClose={closeContextMenu}
            />
          )}
        </AnimatePresence>
      )}
    </div>
  );
});
