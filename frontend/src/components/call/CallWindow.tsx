import { Maximize2, Mic, MicOff, Minimize2, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { Swap } from '@/components/ui/Swap';
import { cn } from '@/lib/cn';
import { formatDuration } from '@/lib/format';
import { Pop } from '@/motion/Pop';
import { useLannerStore } from '@/store/useLannerStore';
import type { Call } from '@/transport';

const EDGE = 12;

/**
 * A call lies over the app and leaves it usable: write, open another chat, move
 * the window aside, or make it small. Nothing here takes the focus from the
 * message box. It is above dialogs and open photos: a call must always be
 * possible to answer and to end.
 */
export function CallWindow() {
  const call = useLannerStore((s) => s.call);
  return <AnimatePresence>{call && <Frame key={call.id} call={call} />}</AnimatePresence>;
}

function Frame({ call }: { call: Call }) {
  const [small, setSmall] = useState(false);
  const moveRef = useRef<HTMLDivElement>(null);
  /** Where it was dragged to, from the top right corner. */
  const place = useRef({ x: 0, y: 0 });

  /** Never further than the window's edges. */
  const put = useCallback((x: number, y: number) => {
    const el = moveRef.current;
    if (!el) return;
    const left = el.offsetLeft;
    const top = el.offsetTop;
    place.current = {
      x: Math.max(EDGE - left, Math.min(window.innerWidth - EDGE - left - el.offsetWidth, x)),
      y: Math.max(EDGE - top, Math.min(window.innerHeight - EDGE - top - el.offsetHeight, y)),
    };
    el.style.transform = `translate(${place.current.x}px, ${place.current.y}px)`;
  }, []);
  useLayoutEffect(() => put(place.current.x, place.current.y), [put, small, call.video]);
  useEffect(() => {
    const again = () => put(place.current.x, place.current.y);
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, [put]);

  const drag = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const start = { x: e.clientX - place.current.x, y: e.clientY - place.current.y };
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: Event) => put((ev as PointerEvent).clientX - start.x, (ev as PointerEvent).clientY - start.y);
    const stop = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', stop);
      el.removeEventListener('pointercancel', stop);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  };

  /** A click in here gives the focus back to whatever was being typed in. */
  const typedIn = useRef<Element | null>(null);
  const ringing = call.incoming && call.state === 'ringing';
  return (
    <div ref={moveRef} className="fixed top-[72px] right-5 z-[60] max-w-[calc(100vw-24px)]">
      <Pop away="translateY(-16px) scale(0.92)" className="origin-top-right">
        <section
          aria-label={`${call.video ? 'Video' : 'Voice'} call with ${call.title}`}
          onPointerDownCapture={() => {
            typedIn.current = document.activeElement;
          }}
          onPointerDown={drag}
          onClick={(e) => {
            const field = typedIn.current;
            // `detail` is 0 when a key pressed the button
            if (e.detail > 0 && field instanceof HTMLElement && field.isConnected && !e.currentTarget.contains(field)) {
              field.focus({ preventScroll: true });
            }
          }}
          className="touch-none cursor-grab rounded-2xl bg-raised text-ink shadow-(--c-shadow) active:cursor-grabbing"
        >
          <AnimatePresence initial={false} mode="popLayout">
            {small && !ringing ? (
              <Pop key="small" away="scale(1.12)" className="flex h-14 w-[296px] origin-top-right items-center gap-2 ps-2 pe-2">
                <Avatar name={call.title} seed={call.chatId} url={call.avatarUrl} size={40} />
                <span className="min-w-0 flex-1">
                  <bdi className="block truncate text-[14px] leading-5 font-semibold">{call.title}</bdi>
                  <State call={call} />
                </span>
                <MuteButton call={call} size={36} />
                <EndButton size={36} />
                <button type="button" aria-label="Make the call larger" title="Larger" onClick={() => setSmall(false)} className="press focus-ring-in flex h-9 w-9 items-center justify-center rounded-full text-ink2 hover:bg-hover hover:text-ink">
                  <Maximize2 size={17} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </Pop>
            ) : (
              <Pop
                key="large"
                away="scale(0.88)"
                className={cn('flex max-w-full origin-top-right flex-col', call.video ? 'w-[440px]' : 'w-[296px]')}
              >
                <Large call={call} ringing={ringing} onSmall={() => setSmall(true)} />
              </Pop>
            )}
          </AnimatePresence>
        </section>
      </Pop>
    </div>
  );
}

function Large({ call, ringing, onSmall }: { call: Call; ringing: boolean; onSmall: () => void }) {
  const { answerCall, endCall, setCall } = useLannerStore.getState();
  const me = useLannerStore((s) => s.accounts.find((a) => a.id === call.accountId));
  const live = call.state === 'active';
  const waiting = call.state === 'calling' || call.state === 'ringing';
  const over = call.state === 'ended';
  const shown = call.video && live && call.avatarUrl;
  return (
    <>
      <div className="flex h-11 items-center ps-4 pe-1.5">
        <p className="flex-1 text-[12px] font-semibold text-ink2">
          {call.demo ? 'Demo call, nobody is called' : call.video ? 'Video call' : 'Voice call'}
        </p>
        {!ringing && !over && (
          <button type="button" aria-label="Make the call smaller" title="Smaller" onClick={onSmall} className="press focus-ring-in flex h-8 w-8 items-center justify-center rounded-full text-ink2 hover:bg-hover hover:text-ink">
            <Minimize2 size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className={cn('relative flex flex-col items-center justify-center', call.video ? 'mx-3 h-[248px] overflow-hidden rounded-xl bg-inset' : 'pt-3 pb-1')}>
        {shown && (
          <img src={call.avatarUrl} alt="" draggable={false} className="content-in absolute inset-0 h-full w-full object-cover" />
        )}
        <div className={cn('fade flex flex-col items-center', shown && 'opacity-0')}>
          <span className="relative flex">
            {waiting && <span aria-hidden="true" className="call-ring absolute inset-0 rounded-full border-2 border-green-text" />}
            {waiting && <span aria-hidden="true" className="call-ring absolute inset-0 rounded-full border-2 border-green-text [animation-delay:calc(-800ms*var(--slow,1))]" />}
            <span className="relative flex">
              <Avatar name={call.title} seed={call.chatId} url={call.avatarUrl} size={88} />
            </span>
          </span>
        </div>
        {call.video && (
          <AnimatePresence initial={false}>
            {live && call.camera && (
              <Pop key="me" away="scale(0.6)" className="absolute right-2.5 bottom-2.5 flex h-[68px] w-[92px] origin-bottom-right flex-col items-center justify-center gap-1 rounded-lg bg-raised text-[11px] text-ink2 shadow-(--c-shadow)">
                <Avatar name={me?.label ?? 'You'} seed={call.accountId} url={me?.avatarUrl} size={28} />
                Your camera
              </Pop>
            )}
          </AnimatePresence>
        )}
      </div>
      <div className="px-4 pt-3 text-center">
        <bdi className="block truncate text-[17px] leading-6 font-semibold">{call.title}</bdi>
        <State call={call} large />
      </div>
      <div className={cn('travel flex items-start justify-center gap-4 pt-4 pb-5', over && 'pointer-events-none opacity-40')}>
        {ringing ? (
          <>
            <Labelled text="Decline">
              <HangUp size={52} label="Decline" onClick={() => void endCall()} />
            </Labelled>
            <Labelled text="Answer">
              <button type="button" aria-label="Answer" onClick={() => void answerCall()} className="press focus-ring flex h-13 w-13 items-center justify-center rounded-full bg-green text-green-ink">
                {call.video ? <Video size={23} strokeWidth={2} aria-hidden="true" /> : <Phone size={22} strokeWidth={2} aria-hidden="true" />}
              </button>
            </Labelled>
          </>
        ) : (
          <>
            <MuteButton call={call} size={48} />
            {call.video && (
              <Toggle
                off={!call.camera}
                size={48}
                label={call.camera ? 'Turn your camera off' : 'Turn your camera on'}
                onClick={() => void setCall({ camera: !call.camera })}
                icon={call.camera ? Video : VideoOff}
              />
            )}
            <EndButton size={48} />
          </>
        )}
      </div>
      <span className="sr-only" role="status">
        {ringing ? `${call.title} is calling` : ''}
      </span>
    </>
  );
}

function Labelled({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <span className="flex w-20 flex-col items-center gap-1.5 text-[12px] text-ink2">
      {children}
      <span aria-hidden="true">{text}</span>
    </span>
  );
}

const WORDS: Record<NonNullable<Call['endReason']>, string> = {
  hungUp: 'Call ended',
  declined: 'Declined',
  noAnswer: 'No answer',
  missed: 'Missed call',
};

function State({ call, large }: { call: Call; large?: boolean }) {
  const [now, setNow] = useState(Date.now);
  const live = call.state === 'active';
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [live]);
  const text =
    call.state === 'active'
      ? formatDuration(Math.max(0, now - Date.parse(call.answeredAt ?? '')))
      : call.state === 'ended'
        ? WORDS[call.endReason ?? 'hungUp']
        : call.state === 'calling'
          ? 'Calling…'
          : call.incoming
            ? `Incoming ${call.video ? 'video' : 'voice'} call`
            : 'Ringing…';
  return (
    <span key={live ? 'live' : text} className={cn('content-in block truncate text-ink2 tabular-nums', large ? 'text-[14px] leading-5' : 'text-[12px] leading-4')}>
      {text}
    </span>
  );
}

function Toggle({
  off,
  size,
  label,
  icon: Icon,
  onClick,
}: {
  off: boolean;
  size: number;
  label: string;
  icon: typeof Mic;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      style={{ width: size, height: size }}
      className={cn('press focus-ring flex shrink-0 items-center justify-center rounded-full', off ? 'bg-ink text-bg' : 'bg-inset text-ink hover:bg-hover')}
    >
      <Swap id={off ? 'off' : 'on'}>
        <Icon size={Math.round(size * 0.44)} strokeWidth={1.75} aria-hidden="true" />
      </Swap>
    </button>
  );
}

function MuteButton({ call, size }: { call: Call; size: number }) {
  const setCall = useLannerStore((s) => s.setCall);
  return (
    <Toggle
      off={call.muted}
      size={size}
      label={call.muted ? 'Turn your microphone on' : 'Turn your microphone off'}
      onClick={() => void setCall({ muted: !call.muted })}
      icon={call.muted ? MicOff : Mic}
    />
  );
}

function HangUp({ size, label, onClick }: { size: number; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      style={{ width: size, height: size }}
      className="press focus-ring flex shrink-0 items-center justify-center rounded-full bg-hangup text-white"
    >
      <PhoneOff size={Math.round(size * 0.44)} strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

function EndButton({ size }: { size: number }) {
  const endCall = useLannerStore((s) => s.endCall);
  return <HangUp size={size} label="Hang up" onClick={() => void endCall()} />;
}
