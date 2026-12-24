import { ArrowUp, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { SPRING_FLUID } from '@/motion/springs';
import {
  answerFromNotice,
  askNotice,
  listenForNotices,
  muteFromNotice,
  readFromNotice,
  type NoticeCard,
} from '@/transport/notice';

interface Shown extends NoticeCard {
  key: string;
  count: number;
  /** Changes with every message, so the time starts again. */
  at: number;
  /** Came while another one was held, and there is no room beside it: shown when that is let go. */
  later?: boolean;
  /** Read elsewhere while it was held: goes when it is let go. */
  seen?: boolean;
}

/** More than this fill the screen; the others are in the chat list. */
const MOST = 3;
/** The room for what pointing at a card opens. The window has it from the start, so nothing has to move then. */
const ANSWER_ROOM = 84;
const REST_MS = 180;
const OUT = { duration: 0.16, ease: 'easeIn' } as const;

/** A pill is alone; of the cards the newest stay. */
const trim = (cards: Shown[]) => cards.slice(cards[cards.length - 1]?.style === 'pill' ? -1 : -MOST);

const quietly = (doing: Promise<void>) => void doing.catch(() => {});

/** Lanner's own notifications, alone in a small window of their own. */
export function Notices() {
  const [all, setCards] = useState<Shown[]>([]);
  const cards = all.filter((c) => !c.later);
  // Whoever points at one, or answers, still reads: the time of all of them waits
  const [held, setHeld] = useState(false);
  const [typing, setTyping] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const busy = held || typing !== null;
  const holding = useRef(false);
  useEffect(() => {
    holding.current = busy;
    // Let go of: what was read elsewhere goes, what waited comes
    if (!busy)
      setCards((now) =>
        now.some((c) => c.seen || c.later)
          ? trim(now.filter((c) => !c.seen).map((c) => (c.later ? { ...c, later: false, at: Date.now() } : c)))
          : now,
      );
  }, [busy]);
  const drop = (key: string) => {
    setTyping((now) => (now === key ? null : now));
    setCards((now) => now.filter((c) => c.key !== key));
  };

  /** Done with by the person: on the other screens too. One whose time is over goes from each by itself. */
  const done = (card: Shown) => {
    drop(card.key);
    quietly(askNotice({ do: 'gone', accountId: card.accountId, chatId: card.chatId }));
  };

  useEffect(
    () =>
      listenForNotices((order) => {
        if (order.do === 'clear') {
          // Nothing is taken away from under the mouse, or from somebody who answers
          if (holding.current) setCards((now) => now.filter((c) => !c.later).map((c) => ({ ...c, seen: true })));
          else setCards([]);
        }
        const card = order.card;
        if (order.do === 'drop' && card) drop(`${card.accountId}\n${card.chatId}`);
        if (order.do !== 'add' || !card) return;
        document.documentElement.dataset.theme = card.dark ? 'obsidian' : 'alabaster';
        document.documentElement.classList.toggle('dark', card.dark);
        const key = `${card.accountId}\n${card.chatId}`;
        const hold = holding.current;
        setCards((now) => {
          const old = now.find((c) => c.key === key);
          const next: Shown = { ...card, key, count: (old?.count ?? 0) + 1, at: Date.now(), later: old?.later };
          // One of the same chat stays where it is and says the newest
          if (old) return now.map((c) => (c.key === key ? next : c));
          if (!hold) return trim([...now, next]);
          const room = now.filter((c) => !c.later).length < (card.style === 'pill' ? 1 : MOST);
          return [...now, { ...next, later: !room }];
        });
      }),
    [],
  );

  const last = cards[cards.length - 1];
  const place = useRef<NoticeCard['place']>('bottom-right');
  const pill = useRef(false);
  if (last) [place.current, pill.current] = [last.place, last.style === 'pill'];
  const top = place.current.startsWith('top');

  // The window is as large as what is in it, or it would swallow clicks meant for what lies behind.
  // Under the mouse, or while somebody answers, it may only grow: a longer message has to fit, but nothing may slide away
  const told = useRef({ width: 0, height: 0 });
  // Not `:hover`: a window that hides under the mouse never hears that the mouse left
  const pointed = useRef(false);
  const fit = useCallback((all = false) => {
    const el = box.current;
    if (!el || el.childElementCount === 0) return;
    const now = told.current;
    const busy = !all && (pointed.current || el.contains(document.activeElement));
    const next = busy
      ? { width: Math.max(now.width, el.offsetWidth), height: Math.max(now.height, el.offsetHeight) }
      : { width: el.offsetWidth, height: el.offsetHeight + (pill.current ? 0 : ANSWER_ROOM) };
    if (!all && next.width === now.width && next.height === now.height) return;
    told.current = next;
    quietly(askNotice({ do: 'size', ...next }));
  }, []);
  useLayoutEffect(() => {
    if (!box.current || cards.length === 0) return;
    fit(true);
    const watch = new ResizeObserver(() => fit());
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [cards.length, fit]);
  // Let go of, it may shrink again
  useEffect(() => {
    pointed.current = held;
    if (!held && !typing) fit();
  }, [held, typing, fit]);
  // The last one is gone and the window with it, also when it was pressed: the next one starts afresh
  const empty = cards.length === 0;
  useEffect(() => {
    if (empty) setHeld(false);
  }, [empty]);

  return (
    <div className={cn('fixed inset-0 flex overflow-hidden', top ? 'items-start' : 'items-end', place.current === 'top' ? 'justify-center' : 'justify-end')}>
      <div
        ref={box}
        role="log"
        aria-label="New messages"
        className="flex w-max flex-col gap-2 p-3"
        // Moving too: a window that hid under the mouse may think it never left, and then nothing enters
        onMouseEnter={() => setHeld(true)}
        onMouseMove={() => setHeld(true)}
        onMouseLeave={() => setHeld(false)}
      >
        <AnimatePresence onExitComplete={() => cards.length === 0 && quietly(askNotice({ do: 'hide' }))}>
          {cards.map((card) => {
            const Look = card.style === 'pill' ? Pill : Card;
            const from = card.style === 'pill' ? { y: card.place.startsWith('bottom') ? 24 : -24 } : { x: card.place === 'bottom-left' ? -32 : 32 };
            return (
              <motion.div
                key={card.key}
                layout="position"
                initial={{ opacity: 0, ...from }}
                animate={{ opacity: 1, x: 0, y: 0 }}
                exit={{ opacity: 0, ...from, transition: OUT }}
                transition={SPRING_FLUID}
              >
                <Clock run={!busy} card={card} onEnd={() => drop(card.key)} />
                <Look card={card} typing={typing === card.key} onTyping={(on) => setTyping(on ? card.key : null)} onGone={() => done(card)} />
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}

/** Takes the card away after its time. Pointing at it starts the time again. */
function Clock({ run, card, onEnd }: { run: boolean; card: Shown; onEnd: () => void }) {
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  });
  useEffect(() => {
    if (!run || card.seconds === 0) return;
    const id = window.setTimeout(() => end.current(), card.seconds * 1000);
    return () => window.clearTimeout(id);
  }, [run, card.at, card.seconds]);
  return null;
}

interface LookProps {
  card: Shown;
  typing: boolean;
  onTyping: (on: boolean) => void;
  onGone: () => void;
}

function openChat(card: Shown, onGone: () => void) {
  quietly(askNotice({ do: 'open', accountId: card.accountId, chatId: card.chatId }));
  onGone();
}

function Pill({ card, onGone }: LookProps) {
  return (
    <button
      type="button"
      onClick={() => openChat(card, onGone)}
      className="focus-ring flex h-12 max-w-[460px] items-center gap-2.5 rounded-full border border-line bg-raised ps-2 pe-5 text-start"
    >
      <Avatar name={card.title} seed={card.chatId} url={card.avatarUrl} isGroup={card.isGroup} size={32} />
      <bdi className="max-w-[180px] shrink-0 truncate text-[14px] font-semibold text-ink">{card.title}</bdi>
      <bdi className="min-w-0 truncate text-[14px] text-ink2">{card.text}</bdi>
      {card.count > 1 && <Count n={card.count} />}
    </button>
  );
}

function Count({ n }: { n: number }) {
  return (
    <span aria-label={`${n} new messages`} className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-green px-1.5 text-[12px] font-semibold text-green-ink tabular-nums">
      {n}
    </span>
  );
}

function Card({ card, typing, onTyping, onGone }: LookProps) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'' | 'sending' | 'failed'>('');
  const sample = !card.chatId;
  // A card at the bottom grows upwards: only when the mouse rests, or Close would slide away from under it
  const [open, setOpen] = useState(false);
  const rest = useRef(0);
  const wait = () => {
    window.clearTimeout(rest.current);
    rest.current = window.setTimeout(() => setOpen(true), REST_MS);
  };
  useEffect(() => () => window.clearTimeout(rest.current), []);
  const send = () => {
    const body = text.trim();
    if (!body || state === 'sending') return;
    setState('sending');
    answerFromNotice(card, body).then(onGone, () => setState('failed'));
  };
  const act = (doing: () => Promise<void>) => () => {
    if (!sample) quietly(doing());
    onGone();
  };
  return (
    <div
      data-open={open || typing || undefined}
      onMouseEnter={wait}
      onMouseLeave={() => {
        window.clearTimeout(rest.current);
        setOpen(false);
      }}
      className="notice-card relative w-[380px] rounded-2xl border border-line bg-raised"
    >
      <button type="button" onClick={() => openChat(card, onGone)} className="focus-ring flex w-full gap-3 rounded-2xl p-3.5 pe-11 text-start">
        <Avatar name={card.title} seed={card.chatId} url={card.avatarUrl} isGroup={card.isGroup} size={44} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <bdi className="truncate text-[15px] font-semibold text-ink">{card.title}</bdi>
            {card.count > 1 && <Count n={card.count} />}
          </span>
          <span {...getBidiProps(card.text)} className="line-clamp-2 text-[14px] leading-5 break-words text-ink2">
            {card.text}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label="Close"
        title="Close"
        onClick={onGone}
        onMouseEnter={() => window.clearTimeout(rest.current)}
        onMouseLeave={wait}
        className="press focus-ring absolute end-2 top-2 flex h-8 w-8 items-center justify-center rounded-full text-ink3 hover:bg-hover hover:text-ink"
      >
        <X size={16} strokeWidth={2} />
      </button>
      {!card.noReply && (
      <div className="notice-answer px-3.5">
        <div className="flex items-center gap-2">
          <input
            dir="auto"
            value={text}
            aria-label={`Answer ${card.title}`}
            placeholder={state === 'failed' ? 'Not sent. Try again' : 'Reply'}
            disabled={sample}
            onPointerDown={() => quietly(askNotice({ do: 'type' }))}
            onFocus={() => onTyping(true)}
            onBlur={() => !text && onTyping(false)}
            onChange={(e) => {
              setText(e.target.value);
              setState('');
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter' && !e.repeat) send();
              else if (e.key === 'Escape') onGone();
            }}
            className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-inset px-3 text-[14px] text-ink outline-none placeholder:text-ink3 focus:border-green-text"
          />
          <button
            type="button"
            aria-label="Send"
            disabled={!text.trim() || state === 'sending'}
            onClick={send}
            className="press focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-green text-green-ink disabled:opacity-40"
          >
            <ArrowUp size={18} strokeWidth={2.25} />
          </button>
        </div>
        <p role="status" className="sr-only">
          {state === 'failed' ? 'Not sent. Try again.' : ''}
        </p>
        <div className="flex gap-1 py-1.5 text-[13px] text-ink2">
          {state === 'failed' ? (
            <span className="px-2 py-1.5 text-danger">Not sent. Press Enter to try again.</span>
          ) : (
            <>
              <button type="button" onClick={act(() => readFromNotice(card))} className="focus-ring rounded-lg px-2 py-1.5 hover:bg-hover hover:text-ink">
                Mark as read
              </button>
              <button type="button" onClick={act(() => muteFromNotice(card, 60))} className="focus-ring rounded-lg px-2 py-1.5 hover:bg-hover hover:text-ink">
                Mute for 1 hour
              </button>
            </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}
