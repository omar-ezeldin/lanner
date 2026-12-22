import { Mic } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Tail } from '@/components/chat/Tail';
import { cn } from '@/lib/cn';
import { shortNames } from '@/lib/reactions';
import { playOpenFrom } from '@/motion/growFrom';
import { SLOW_MO_FACTOR } from '@/motion/springs';
import { useLannerStore, type Typist } from '@/store/useLannerStore';

/** Close around what is in it, with room for the jump. It never changes while the dots move. */
export const TYPING_BOX = { width: { typing: 41, recording: 62 }, height: 28, name: 20 } as const;
/** Three jumps, until every dot is back (index.css). */
const ROUND_MS = 1860;
/** "Stopped" often comes just before the message itself. */
const STAYS_MS = 700;
const LEAVES_MS = 150;

export interface TypingNow {
  people: Typist[];
  leaving: boolean;
}

/** Who writes in this chat, a moment longer than they do. */
export function useTypingNow(chatId: string): [TypingNow | null, () => void] {
  const people = useLannerStore((s) => s.typingByChat[chatId]?.people);
  const [now, setNow] = useState<TypingNow | null>(null);
  const [seen, setSeen] = useState<Typist[] | undefined>(undefined);
  if (seen !== people) {
    setSeen(people);
    if (people) setNow({ people, leaving: false });
  }
  useEffect(() => {
    if (people || !now) return;
    const slow = useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1;
    const id = window.setTimeout(
      () => setNow(now.leaving ? null : { ...now, leaving: true }),
      now.leaving ? LEAVES_MS * slow : STAYS_MS,
    );
    return () => window.clearTimeout(id);
  }, [now, people]);
  return [now, () => setNow(null)];
}

/** Three dots, the last one jumping over the others, or a microphone with a voice that moves. */
export function TypingMarks({ state }: { state: Typist['state'] }) {
  // By the clock: the dots that fade into the message go on where the bubble's were
  const [began] = useState(() => -(performance.now() % (ROUND_MS * (useLannerStore.getState().slowMo ? SLOW_MO_FACTOR : 1))));
  return state === 'recording' ? (
    <span className="flex items-center gap-1.5 text-green-text">
      <Mic size={15} strokeWidth={2} />
      <span className="flex h-4 items-center gap-[3px]">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="voice-slice h-4 w-[2.5px] rounded-full bg-current" style={{ '--i': i } as React.CSSProperties} />
        ))}
      </span>
    </span>
  ) : (
    <span className="relative block h-[5px] w-[21px] translate-y-[3px] text-ink2" style={{ '--began': `${began}ms` } as React.CSSProperties}>
      {[0, 1, 2].map((i) => (
        <span key={i} className="typing-dot absolute top-0 left-0" style={{ '--i': i } as React.CSSProperties}>
          <span className="typing-hop block h-[5px] w-[5px] rounded-full bg-current" />
        </span>
      ))}
    </span>
  );
}

interface TypingBubbleProps {
  now: TypingNow;
  /** Their last message stands right above, so this one goes on from it. */
  joined: boolean;
  named: boolean;
  colour?: string;
}

/** Where the next message will be. The header says the same in words. */
export function TypingBubble({ now, joined, named, colour }: TypingBubbleProps) {
  const slowMo = useLannerStore((s) => s.slowMo);
  const state = now.people[0]!.state;
  const width = TYPING_BOX.width[state];
  const box = useRef<HTMLDivElement>(null);
  const was = useRef({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = box.current!;
    const from = was.current;
    was.current = { width: el.offsetWidth, height: el.offsetHeight };
    if (from.width && from.width < el.offsetWidth) return playOpenFrom(el, from, useLannerStore.getState().slowMo);
  }, [state]);
  return (
    <div
      aria-hidden="true"
      data-typing={state}
      className={cn('origin-top-left', now.leaving ? 'message-leave' : 'message-arrive')}
      style={{ '--slow': slowMo ? SLOW_MO_FACTOR : 1 } as React.CSSProperties}
    >
      <div
        ref={box}
        className={cn('relative w-fit max-w-[min(75%,620px)] rounded-[10px] bg-in px-2.5', !joined && 'rounded-tl-none')}
        style={{ minWidth: width }}
      >
        {!joined && <Tail fromMe={false} />}
        {named && (
          <p className="truncate pt-[5px] text-[14px] leading-5 font-semibold" style={{ color: colour, height: TYPING_BOX.name + 5 }}>
            <bdi>{shortNames(now.people.map((p) => p.name ?? ''))}</bdi>
          </p>
        )}
        <span key={state} className="content-in flex items-center justify-center" style={{ height: TYPING_BOX.height - (named ? 5 : 0), width: width - 20 }}>
          <TypingMarks state={state} />
        </span>
      </div>
    </div>
  );
}
