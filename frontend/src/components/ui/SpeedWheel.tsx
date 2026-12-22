import { cn } from '@/lib/cn';
import { VOICE_SPEEDS, type VoiceSpeed } from '@/store/useLannerStore';

/** From one speed to the next: close enough that the button is never empty, far enough that only one shows. */
const STEP = 22;

/**
 * A wheel with all the speeds on it. It rolls up, and from the last one back
 * down; a second press halfway goes on from where it is.
 */
export function SpeedWheel({
  speed,
  onNext,
  className,
}: {
  speed: VoiceSpeed;
  onNext: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onNext}
      aria-label={`Change playback speed, currently ${speed}x`}
      className={cn(
        'press flex h-8 w-10 shrink-0 flex-col overflow-hidden rounded-full text-[12px] font-semibold leading-none tabular-nums',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="wheel block pt-[5px]"
        style={{ transform: `translateY(${VOICE_SPEEDS.indexOf(speed) * -STEP}px)` }}
      >
        {VOICE_SPEEDS.map((s) => (
          <span key={s} style={{ height: STEP }} className="flex items-center justify-center">
            {s}×
          </span>
        ))}
      </span>
    </button>
  );
}
