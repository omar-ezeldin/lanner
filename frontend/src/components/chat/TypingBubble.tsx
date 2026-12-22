import { Mic } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Tail } from '@/components/chat/Tail';
import { Avatar } from '@/components/ui/Avatar';
import { cn } from '@/lib/cn';
import { playOpenFrom } from '@/motion/growFrom';
import { SLOW_MO_FACTOR, SPRING_SNAPPY } from '@/motion/springs';
import { useLannerStore, type Typist } from '@/store/useLannerStore';

/** As high as a message of one line, which it becomes, with room for the jump. It never changes while the dots move. */
export const TYPING_BOX = { width: { typing: 41, recording: 62 }, height: 33 } as const;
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

const FACE = TYPING_BOX.height;
const NEXT_FACE = 26;
const MOST_FACES = 3;
/** How far their pictures push the bubble in. */
const roomFor = (count: number) => (count ? FACE + (Math.min(count, MOST_FACES + 1) - 1) * NEXT_FACE + 14 : 0);

function Face({ chatId, person }: { chatId: string; person: Typist }) {
  const url = useLannerStore((s) => s.chatDetailsById[chatId]?.participants.find((p) => p.id === person.id)?.avatarUrl);
  return <Avatar name={person.name ?? ''} seed={person.id} url={url} size={FACE} />;
}

interface TypingBubbleProps {
  chatId: string;
  now: TypingNow;
  /** Their last message stands right above, so this one goes on from it. */
  joined: boolean;
  /** In a group: who it is. */
  faces: boolean;
}

/** Where the next message will be. The header says who it is in words. */
export function TypingBubble({ chatId, now, joined, faces }: TypingBubbleProps) {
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
  const more = now.people.length - MOST_FACES;
  // Whoever wrote last comes first in the list, over and over: here everybody keeps their place
  const shown = faces ? [...now.people].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, MOST_FACES) : [];
  const room = faces ? roomFor(now.people.length) : 0;
  return (
    <div
      aria-hidden="true"
      data-typing={state}
      className={cn('relative origin-top-left', now.leaving ? 'message-leave' : 'message-arrive')}
      style={{ '--slow': slowMo ? SLOW_MO_FACTOR : 1 } as React.CSSProperties}
    >
      <AnimatePresence initial={false}>
        {shown.map((person, i) => (
          <motion.span
            key={person.id}
            data-typing-face
            className="absolute top-0 left-0 rounded-full ring-2 ring-bg"
            style={{ zIndex: MOST_FACES - i }}
            initial={{ x: i * NEXT_FACE, scale: 0.4, opacity: 0 }}
            animate={{ x: i * NEXT_FACE, scale: 1, opacity: 1 }}
            exit={{ scale: 0.4, opacity: 0 }}
            transition={SPRING_SNAPPY}
          >
            <Face chatId={chatId} person={person} />
          </motion.span>
        ))}
        {faces && more > 0 && (
          <motion.span
            key="more"
            data-typing-more
            className="absolute top-0 left-0 grid place-items-center rounded-full bg-raised text-[11px] font-semibold text-ink2 tabular-nums ring-2 ring-bg"
            style={{ width: FACE, height: FACE }}
            initial={{ x: MOST_FACES * NEXT_FACE, scale: 0.4, opacity: 0 }}
            animate={{ x: MOST_FACES * NEXT_FACE, scale: 1, opacity: 1 }}
            exit={{ scale: 0.4, opacity: 0 }}
            transition={SPRING_SNAPPY}
          >
            +{more}
          </motion.span>
        )}
      </AnimatePresence>
      <motion.div className="w-fit" initial={false} animate={{ x: room }} transition={SPRING_SNAPPY}>
        <div ref={box} data-room={room} className={cn('relative w-fit rounded-[10px] bg-in px-2.5', !joined && 'rounded-tl-none')} style={{ minWidth: width }}>
          {!joined && <Tail fromMe={false} />}
          <span key={state} className="content-in flex items-center justify-center" style={{ height: TYPING_BOX.height, width: width - 20 }}>
            <TypingMarks state={state} />
          </span>
        </div>
      </motion.div>
    </div>
  );
}
