import { Check, RotateCw } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { QrCode } from '@/components/link/QrCode';
import { LannerMark } from '@/components/LannerMark';
import { Button } from '@/components/ui/Button';
import { Caret } from '@/components/ui/Caret';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/cn';
import { Pop } from '@/motion/Pop';
import { useLannerStore } from '@/store/useLannerStore';

const PLATE = 304;
const OTHER_WAY =
  'press focus-ring -ms-1 rounded-lg px-1 py-1 text-[14px] font-semibold text-green-text hover:underline';

/** Linking another phone, or the same one again: over the app. */
export function LinkWindow() {
  const linking = useLannerStore((s) => s.linking);
  const closeLinking = useLannerStore((s) => s.closeLinking);
  const again = useLannerStore((s) => s.accounts.find((a) => a.id === s.linking?.accountId));
  const none = useLannerStore((s) => s.initialized && s.accounts.length === 0);
  return createPortal(
    <Dialog
      open={linking !== null && !none}
      onClose={closeLinking}
      title={again ? 'Link this phone again' : 'Link another phone'}
      width={720}
    >
      <div className="overflow-y-auto px-6 pt-3 pb-7">
        <LinkPhone only={again?.phoneNumber} />
      </div>
    </Dialog>,
    document.body,
  );
}

/** The first thing there is, before any phone is linked. */
export function Welcome() {
  return (
    <main className="absolute inset-0 z-40 flex overflow-y-auto bg-bg px-6 py-10">
      <div className="content-in m-auto w-full max-w-[720px]">
        <LannerMark size={52} className="-ms-1.5 mb-5 text-ink" />
        <h1 className="mb-7 max-w-[16ch] text-[32px] leading-[1.15] font-semibold tracking-[-0.02em] text-balance text-ink">
          Your WhatsApp, on this computer
        </h1>
        <LinkPhone />
        <p className="mt-9 max-w-[60ch] text-[12px] leading-[1.6] text-ink3">
          Lanner isn’t made by WhatsApp. It links to your phone the way WhatsApp Web does, and your chats are saved on
          this computer only.
        </p>
      </div>
    </main>
  );
}

function LinkPhone({ only }: { only?: string }) {
  const link = useLannerStore((s) => s.link);
  const startLink = useLannerStore((s) => s.startLink);
  const [typing, setTyping] = useState(false);
  const [number, setNumber] = useState(only ?? '');
  const asked = useRef('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void startLink();
    return () => void useLannerStore.getState().closeLinking();
  }, [startLink]);

  const byNumber = Boolean(link.phoneCode) || typing;
  const ready = number.replace(/\D/g, '').length >= 8;
  const retry = () => {
    void startLink(asked.current || undefined);
  };

  return (
    <div className="flex items-start gap-10 max-[640px]:flex-col max-[640px]:gap-7">
      <div
        className="relative grid shrink-0 place-items-center overflow-hidden rounded-2xl bg-white"
        style={{ width: PLATE, height: PLATE }}
        aria-live="polite"
      >
        <AnimatePresence initial={false}>
          {link.phase === 'waiting' && link.phoneCode ? (
            <Plate key="typed">
              <span className="text-[13px] text-[#48564e]">Type this on your phone</span>
              <span dir="ltr" className="mt-2 text-[34px] leading-none font-semibold tracking-[0.06em] text-[#101814] tabular-nums select-text">
                {link.phoneCode}
              </span>
            </Plate>
          ) : link.phase === 'waiting' && link.qr ? (
            <Plate key={link.qr}>
              {/* Steps back while the number is the way */}
              <span className="fade" style={{ opacity: typing ? 0.12 : 1 }}>
                <QrCode text={link.qr} size={PLATE - 32} />
              </span>
              <span
                aria-hidden={!typing}
                className="fade pointer-events-none absolute px-10 text-center text-[14px] leading-5 font-semibold text-[#101814]"
                style={{ opacity: typing ? 1 : 0 }}
              >
                Your code to type comes here
              </span>
            </Plate>
          ) : link.phase === 'done' ? (
            <Plate key="done">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-[#0d8044] text-white">
                <Check size={30} strokeWidth={2.25} aria-hidden="true" />
              </span>
              <span className="mt-4 text-[15px] font-semibold text-[#101814]">Linked</span>
              <span className="mt-1 text-[13px] text-[#48564e]">Your chats are coming in</span>
            </Plate>
          ) : link.phase === 'expired' || link.phase === 'failed' ? (
            <Plate key={link.phase}>
              <span className="px-7 text-center text-[14px] leading-5 text-[#101814]">
                {link.phase === 'expired' ? 'This code was there for a while and no longer works.' : (link.error ?? 'That didn’t work.')}
              </span>
              <button
                type="button"
                onClick={retry}
                className="press focus-ring mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-[#0d8044] px-5 text-[14px] font-semibold text-white"
              >
                <RotateCw size={16} strokeWidth={2} aria-hidden="true" />
                {link.phase === 'expired' ? 'New code' : 'Try again'}
              </button>
            </Plate>
          ) : (
            <Plate key="starting">
              <span className="text-[14px] text-[#48564e]">Getting a code…</span>
            </Plate>
          )}
        </AnimatePresence>
      </div>

      <div className="min-w-0 flex-1 pt-1">
        <ol className="space-y-4 text-[15px] leading-[1.45] text-ink">
          <Step n={1}>Open WhatsApp on your phone</Step>
          <Step n={2}>
            Go to <b className="font-semibold">Settings</b>, then <b className="font-semibold">Linked devices</b>
            <span className="block text-[13px] text-ink2">On Android it is in the menu with the three dots</span>
          </Step>
          <Step n={3}>
            {byNumber ? (
              <>
                Tap <b className="font-semibold">Link a device</b>, then{' '}
                <b className="font-semibold">Link with phone number instead</b>
              </>
            ) : (
              <>
                Tap <b className="font-semibold">Link a device</b> and point the camera at the code
              </>
            )}
          </Step>
        </ol>
        {only && <p className="mt-4 text-[13px] text-ink2">Only {only} can be linked here. Its chats stay.</p>}

        <div className="mt-6 min-h-[108px]">
          {typing && !link.phoneCode ? (
            <form
              className="content-in"
              onSubmit={(e) => {
                e.preventDefault();
                if (!ready) return;
                asked.current = number;
                void startLink(number);
              }}
            >
              <label htmlFor="link-number" className="mb-1.5 block text-[13px] text-ink2">
                Your number, with the country code
              </label>
              <div className="flex gap-2">
                <span className="flex h-10 min-w-0 flex-1 items-center rounded-full bg-raised px-4 focus-within:outline-2 focus-within:outline-green-text">
                  <input
                    ref={inputRef}
                    id="link-number"
                    type="tel"
                    dir="ltr"
                    autoFocus
                    autoComplete="tel"
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                    placeholder="+20 10 1234 5678"
                    className="w-full min-w-0 bg-transparent text-[14px] text-ink tabular-nums outline-none placeholder:text-ink3"
                  />
                  <Caret />
                </span>
                <Button main type="submit" disabled={!ready || link.phase === 'starting'}>
                  Get a code
                </Button>
              </div>
              <button type="button" onClick={() => setTyping(false)} className={cn(OTHER_WAY, 'mt-3')}>
                Scan a code instead
              </button>
            </form>
          ) : (
            link.phase !== 'done' && (
              <button
                type="button"
                onClick={() => {
                  if (link.phoneCode) {
                    asked.current = '';
                    setTyping(false);
                    void startLink();
                  } else setTyping(true);
                }}
                className={OTHER_WAY}
              >
                {link.phoneCode ? 'Scan a code instead' : 'No camera? Use your phone number'}
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}

function Plate({ children }: { children: ReactNode }) {
  return (
    <Pop away="scale(0.94)" className="absolute inset-0 flex flex-col items-center justify-center">
      {children}
    </Pop>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3.5">
      <span aria-hidden="true" className="w-3 shrink-0 font-semibold text-green-text tabular-nums">
        {n}
      </span>
      <span>{children}</span>
    </li>
  );
}
