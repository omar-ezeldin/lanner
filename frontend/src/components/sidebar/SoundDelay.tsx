import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from '@/components/ui/Dialog';
import { MOST_DELAY_MS } from '@/lib/soundDelay';
import { soundDelayOf, useLannerStore } from '@/store/useLannerStore';

const EVERY = 1.2;

/** A tick and a light. Whoever hears and sees them together has the right delay. */
export function SoundDelay({ open, onClose }: { open: boolean; onClose: () => void }) {
  return createPortal(
    <Dialog open={open} onClose={onClose} title="Sound delay" width={420}>
      <Tuning />
    </Dialog>,
    document.body,
  );
}

function Tuning() {
  const { name, bluetooth } = useLannerStore((s) => s.speaker);
  const delay = useLannerStore(soundDelayOf);
  const { setSoundDelay, findSpeaker } = useLannerStore.getState();
  const [ticking, setTicking] = useState(false);
  const light = useRef<HTMLSpanElement>(null);
  const now = useRef(delay);
  useEffect(() => {
    now.current = delay;
  }, [delay]);
  useEffect(findSpeaker, [findSpeaker]);

  useEffect(() => {
    if (!ticking) return;
    useLannerStore.getState().pauseVoiceNote();
    const sound = new AudioContext();
    let next = sound.currentTime + 0.3;
    const ticks: number[] = [];
    let frame = 0;
    const look = () => {
      frame = requestAnimationFrame(look);
      while (next < sound.currentTime + 0.6) {
        const tone = sound.createOscillator();
        const loud = sound.createGain();
        tone.frequency.value = 1100;
        loud.gain.setValueAtTime(0.35, next);
        loud.gain.exponentialRampToValueAtTime(0.001, next + 0.06);
        tone.connect(loud).connect(sound.destination);
        tone.start(next);
        tone.stop(next + 0.07);
        ticks.push(next);
        next += EVERY;
      }
      const at = sound.currentTime - (sound.outputLatency || 0) - now.current / 1000;
      while (ticks[1] !== undefined && ticks[1] <= at) ticks.shift();
      const since = at - ticks[0]!;
      if (light.current) light.current.style.opacity = String(since < 0 ? 0.15 : Math.max(0.15, 1 - since * 4));
    };
    look();
    return () => {
      cancelAnimationFrame(frame);
      void sound.close();
    };
  }, [ticking]);

  return (
    <div className="px-6 pt-2 pb-6 text-[14px] text-ink2">
      <p>Headphones without a wire play a moment late. The bar of a voice message and the picture of a video can wait for them.</p>
      <div className="my-5 flex items-center gap-4 rounded-xl bg-inset p-4">
        <span ref={light} aria-hidden="true" className="h-10 w-10 shrink-0 rounded-full bg-green" style={{ opacity: 0.15 }} />
        <p className="min-w-0 flex-1">{ticking ? 'Move the slider until the light and the tick come together.' : 'Put your headphones on, then start the tick.'}</p>
        <button type="button" onClick={() => setTicking(!ticking)} className="press focus-ring h-10 shrink-0 rounded-full bg-green px-4 font-semibold text-green-ink">
          {ticking ? 'Stop' : 'Start'}
        </button>
      </div>
      <label className="block">
        <span className="flex justify-between gap-3">
          <bdi className="min-w-0 truncate font-semibold text-ink">{name || 'This computer'}</bdi>
          <span className="tabular-nums">{delay} ms</span>
        </span>
        <input
          type="range"
          min={0}
          max={MOST_DELAY_MS}
          step={10}
          value={delay}
          onChange={(e) => setSoundDelay(Number(e.target.value))}
          aria-label="Sound delay in milliseconds"
          className="focus-ring mt-3 w-full cursor-pointer accent-(--c-green)"
        />
      </label>
      <p className="mt-2 text-[13px]">
        {bluetooth ? 'Bluetooth starts at 180 ms, which is a guess. ' : ''}Kept for each device by itself.
      </p>
    </div>
  );
}
