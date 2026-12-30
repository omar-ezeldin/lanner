import { AnimatePresence, motion } from 'motion/react';
import { Music } from 'lucide-react';
import { useCallback, useRef } from 'react';
import type { Way } from '@/components/chat/OnItsWay';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';
import { DRAG_FROM_PX, EXIT, SPRING_SNAPPY, scaleTransitionForSlowMo } from '@/motion/springs';
import { useVoiceProgress } from '@/motion/useVoiceProgress';
import { SpeedWheel } from '@/components/ui/SpeedWheel';
import { useLannerStore, type VoiceSpeed } from '@/store/useLannerStore';

/** Not known yet: the file hasn't told its length. */
const NO_TOTAL = '–:––';

const elapsedOf = (ratio: number, durationMs: number) => formatDuration(durationMs * ratio);
const totalOf = (durationMs: number) => (durationMs > 0 ? formatDuration(durationMs) : NO_TOTAL);
const timeWords = (ratio: number, durationMs: number) =>
  durationMs > 0 ? `${elapsedOf(ratio, durationMs)} of ${totalOf(durationMs)}` : elapsedOf(ratio, durationMs);

interface AudioFileProps {
  id: string;
  /** May be '': then it is called what it is. */
  name: string;
  /** "MP3, 37.1 KB", ready made. */
  facts: React.ReactNode;
  /** 0 while the length isn't known yet. */
  durationMs: number;
  fromMe: boolean;
  isActive: boolean;
  isPlaying: boolean;
  storeProgress: number;
  /** When the store's place was true. */
  since: number | null;
  speed: VoiceSpeed;
  /** Its file goes out or comes in: the line is paler until it is here. */
  way?: Way;
  /** A ready round download button. */
  save?: React.ReactNode;
  onTogglePlay: () => void;
  onSeek: (ratio: number) => void;
  onCycleSpeed: () => void;
}

/**
 * An audio file sent as a file: the file card, and it plays. No bars, because
 * nobody drew this one: a plain line you can drag, with the time beside it.
 * Playing moves three transforms per frame and renders nothing, as in VoiceNote.
 */
export function AudioFile({
  id,
  name,
  facts,
  durationMs,
  fromMe,
  isActive,
  isPlaying,
  storeProgress,
  since,
  speed,
  way,
  save,
  onTogglePlay,
  onSeek,
  onCycleSpeed,
}: AudioFileProps) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const snappy = scaleTransitionForSlowMo(SPRING_SNAPPY, slowMo);
  const sliderRef = useRef<HTMLDivElement>(null);
  /** The line itself, without the room around it for the thumb. */
  const railRef = useRef<HTMLDivElement>(null);
  const elapsedRef = useRef<HTMLSpanElement>(null);
  /** Where the press began, and whether it has become a drag. */
  const press = useRef<{ x: number; dragged: boolean } | null>(null);

  const onShow = useCallback(
    (ratio: number) => {
      const percent = String(Math.round(ratio * 100));
      const slider = sliderRef.current;
      if (slider && slider.getAttribute('aria-valuenow') !== percent) {
        slider.setAttribute('aria-valuenow', percent);
      }
      const words = timeWords(ratio, durationMs);
      if (slider && slider.getAttribute('aria-valuetext') !== words) slider.setAttribute('aria-valuetext', words);
      // Only when the text changes: each write lays the text out again
      const label = elapsedOf(ratio, durationMs);
      if (elapsedRef.current && elapsedRef.current.textContent !== label) {
        elapsedRef.current.textContent = label;
      }
    },
    [durationMs],
  );
  const { windowRef, barsRef, lineRef, now, moveTo } = useVoiceProgress({
    durationMs,
    playing: isActive && isPlaying,
    saved: isActive ? storeProgress : 0,
    since: isActive ? since : null,
    speed,
    onShow,
  });

  const ratioFromClientX = (clientX: number) => {
    const rail = railRef.current;
    if (!rail) return 0;
    const rect = rail.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // The right button opens the message's menu
    if (e.button !== 0) return;
    e.preventDefault();
    press.current = { x: e.clientX, dragged: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // The sound is there at once, the line glides after it
    onSeek(ratioFromClientX(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const from = press.current;
    if (!from || (!from.dragged && Math.abs(e.clientX - from.x) < DRAG_FROM_PX)) return;
    from.dragged = true;
    moveTo(ratioFromClientX(e.clientX), false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const dragged = press.current?.dragged;
    press.current = null;
    if (dragged) onSeek(ratioFromClientX(e.clientX));
  };

  const handlePointerCancel = () => {
    press.current = null;
  };

  const initialRatio = isActive ? storeProgress : 0;
  const title = name.trim() || 'Audio file';
  const filled = fromMe ? 'bg-green-text' : 'bg-ink';

  // The file card's glyph, and the button that plays it
  const playButton = (
    <button
      type="button"
      onClick={onTogglePlay}
      aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
      className={cn(
        'press',
        'relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors',
        'focus-ring',
        fromMe ? 'bg-green text-green-ink' : 'bg-ink text-in',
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
            <svg width="18" height="18" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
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
            {/* The same triangle as the voice note's, moved to its centroid */}
            <svg width="18" height="18" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
              <path
                d="M3.6 1.85 C3.6 1.25 4.26 0.88 4.78 1.2 L12.02 5.75 C12.5 6.05 12.5 6.75 12.02 7.05 L4.78 11.6 C4.26 11.92 3.6 11.55 3.6 10.95 Z"
                transform="translate(0, 0.6)"
              />
            </svg>
          </motion.span>
        )}
      </AnimatePresence>
      {/* What kind of file: a note in the corner. The card's colour is see-through, so it lies on the bubble's */}
      <span aria-hidden="true" className={cn('absolute -right-1 -bottom-1 h-[18px] w-[18px] rounded-full', fromMe ? 'bg-out' : 'bg-in')}>
        <span className="flex h-full w-full items-center justify-center rounded-full bg-inset text-(--meta)">
          <Music size={11} strokeWidth={1.75} />
        </span>
      </span>
    </button>
  );

  const seek = (
    <div
      ref={sliderRef}
      role="slider"
      tabIndex={0}
      aria-label="Seek audio"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(initialRatio * 100)}
      aria-valuetext={timeWords(initialRatio, durationMs)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          onSeek(Math.min(1, now() + 0.05));
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          onSeek(Math.max(0, now() - 0.05));
        } else if (e.key === 'Home') {
          e.preventDefault();
          onSeek(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          onSeek(1);
        }
      }}
      // Taller than the line, so it is easy to hit; room at the ends for the thumb
      className="flex h-6 min-w-0 flex-1 cursor-pointer touch-none items-center rounded-md px-1.5 select-none focus-ring"
    >
      <div
        ref={railRef}
        className={cn('fade relative h-1 w-full rounded-full', fromMe ? 'bg-out-meta/40' : 'bg-ink3/45')}
        style={{ opacity: way ? 0.55 : 1 }}
      >
        {/* The played part, seen through a window that slides over it */}
        <div ref={windowRef} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-full">
          <div ref={barsRef} className={cn('h-full w-full rounded-full', filled)} />
        </div>
        {/* The thumb (GPU translate3d only) */}
        <div ref={lineRef} aria-hidden="true" className="pointer-events-none absolute inset-0">
          <span className={cn('absolute top-1/2 left-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full', filled)} />
        </div>
      </div>
    </div>
  );

  return (
    <div data-audio={id} className="flex w-[300px] max-w-full min-w-full flex-col gap-1.5 rounded-lg bg-inset px-3 pt-2.5 pb-2">
      <div className="flex items-center gap-3">
        {playButton}
        <span className="min-w-0 flex-1">
          <bdi data-find className="line-clamp-2 text-[14px] leading-5 font-semibold break-words">
            {title}
          </bdi>
          <span className="block text-[12px] text-(--meta) tabular-nums">{facts}</span>
        </span>
        {save && <span className="flex shrink-0">{save}</span>}
      </div>
      <div dir="ltr" className="flex items-center gap-2">
        {seek}
        <span
          className={cn(
            'shrink-0 text-[11px] font-semibold leading-none whitespace-nowrap tabular-nums',
            fromMe ? 'text-out-meta' : 'text-ink2',
          )}
        >
          <span ref={elapsedRef}>{elapsedOf(initialRatio, durationMs)}</span>
          {' / '}
          {totalOf(durationMs)}
        </span>
        {/* Its place is always there: the line must not get shorter under the pointer */}
        <span className="flex w-10 shrink-0 justify-end">
        <AnimatePresence initial={false}>
          {isActive && (
            <motion.span
              key="speed"
              initial={{ opacity: 0, scale: 0.65 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.65, transition: leave }}
              transition={snappy}
              className="flex shrink-0"
            >
              <SpeedWheel speed={speed} onNext={onCycleSpeed} className="focus-ring bg-green-soft text-green-text" />
            </motion.span>
          )}
        </AnimatePresence>
        </span>
      </div>
    </div>
  );
}
