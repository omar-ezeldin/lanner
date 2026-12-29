import {
  Headphones,
  Monitor,
  CopyCheck,
  AppWindow,
  AudioLines,
  Bell,
  ChevronRight,
  DownloadCloud,
  EyeOff,
  Gauge,
  Ghost,
  HardDriveDownload,
  ImagePlay,
  Keyboard,
  Laptop,
  Lock,
  MessageSquareText,
  MessagesSquare,
  Moon,
  Mic,
  Move,
  Palette,
  PanelBottomClose,
  PhoneIncoming,
  Smartphone,
  Smile,
  Timer,
  Unlink,
  Volume2,
  Send,
  MessageCircle,
  CircleAlert,
  Volume1,
} from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { keepMicrophone, whyNoMicrophone } from '@/lib/recorder';
import { SoundDelay } from '@/components/sidebar/SoundDelay';
import { GifKey } from '@/components/composer/GifKey';
import { EmojiFont } from '@/components/modals/EmojiFont';
import { Profile } from '@/components/sidebar/Profile';
import { Page } from '@/components/sidebar/Page';
import { Avatar } from '@/components/ui/Avatar';
import { Dialog } from '@/components/ui/Dialog';
import { Menu, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { MenuChoice } from '@/components/ui/SubMenu';
import { Switch } from '@/components/ui/Switch';
import { cn } from '@/lib/cn';
import { emojiFontName } from '@/lib/emojiFont';
import { soundDelayOf, useLannerStore, VOICE_SPEEDS } from '@/store/useLannerStore';
import type { DesktopSettings } from '@/transport';

const KEYS: Array<[string, string]> = [
  ['Search everything', 'Ctrl K'],
  ['New chat', 'Alt N'],
  ['Next or previous chat', 'Alt ↓ ↑'],
  ['Reply to the last message', 'Shift ↑, Alt R'],
  ['Then an older or newer one', '↑ ↓'],
  ['Edit your last message', '↑'],
  ['Record a voice message', 'Hold Space'],
  ['Pause it, and go on', 'Space'],
  ['Go to the messages', 'Alt M'],
  ['Move, and open the menu', '↑ ↓ Enter'],
  ['Hide the chat list', 'Ctrl B'],
  ['Close, one thing at a time', 'Esc'],
];

type Part = 'Profile' | 'Phones' | 'Look' | 'Notifications' | 'Sounds' | 'Privacy' | 'Chats' | 'This computer' | 'Keys';
type ChangeDesktop = (change: Partial<DesktopSettings>) => Promise<boolean>;

const icon = { size: 20, strokeWidth: 1.75 } as const;

/** Short names with what is chosen beside them; each opens its own page. */
export function Settings() {
  const account = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId));
  const theme = useLannerStore((s) => s.theme);
  const update = useLannerStore((s) => s.updateState);
  const setUpdateModalOpen = useLannerStore((s) => s.setUpdateModalOpen);
  const { getDesktopSettings, setDesktopSettings, showNotice } = useLannerStore.getState();
  const [part, setPart] = useState<Part | null>(null);
  const [desktop, setDesktopShown] = useState<DesktopSettings | null>(null);
  useEffect(() => void getDesktopSettings().then(setDesktopShown, () => {}), [getDesktopSettings]);
  const setDesktop: ChangeDesktop = async (change) => {
    if (!desktop) return false;
    setDesktopShown({ ...desktop, ...change });
    try {
      await setDesktopSettings(change);
      return true;
    } catch {
      setDesktopShown(desktop);
      showNotice('Couldn’t change it. Try again.');
      return false;
    }
  };

  const sounds = useLannerStore((s) => s.sounds);
  const heard = [...Object.values(sounds), ...(chimes(desktop) ? [desktop.notifySound] : [])];

  // Esc takes one page at a time
  useEffect(() => {
    if (!part) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      setPart(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [part]);

  const parts: Record<Part, ReactNode> = {
    Profile: <Profile />,
    Phones: <Phones />,
    Look: <Look />,
    Notifications: desktop && <Notifications now={desktop} onChange={setDesktop} />,
    Sounds: <Sounds now={desktop} onChange={setDesktop} />,
    Privacy: <Privacy />,
    Chats: <Chats />,
    'This computer': <ThisComputer now={desktop} onChange={setDesktop} />,
    Keys: <Keys />,
  };

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">
        {account && (
          <button
            type="button"
            onClick={() => setPart('Profile')}
            aria-label="Your profile"
            className="focus-ring-in mb-1 flex w-full items-center gap-3.5 rounded-xl px-2.5 py-3 text-start hover:bg-hover"
          >
            <Avatar name={account.label} seed={account.id} url={account.avatarUrl} size={56} />
            <span className="min-w-0 flex-1">
              <bdi className="block truncate text-[15px] font-semibold text-ink">{account.displayName}</bdi>
              <span className="block text-[14px] text-ink2 tabular-nums" dir="ltr">
                {account.phoneNumber}
              </span>
            </span>
            <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" className="text-ink3" />
          </button>
        )}
        <Row icon={<Palette {...icon} />} title="Look" value={theme === 'obsidian' ? 'Dark' : 'Light'} onClick={() => setPart('Look')} />
        {desktop && (
          <Row
            icon={<Bell {...icon} />}
            title="Notifications"
            value={desktop.notify ? STYLES[desktop.notifyStyle] : 'Off'}
            onClick={() => setPart('Notifications')}
          />
        )}
        <Row icon={<Volume2 {...icon} />} title="Sounds" value={heard.every(Boolean) ? 'On' : heard.some(Boolean) ? `${heard.filter(Boolean).length} of ${heard.length}` : 'Off'} onClick={() => setPart('Sounds')} />
        <Row icon={<Lock {...icon} />} title="Privacy" onClick={() => setPart('Privacy')} />
        <Row icon={<MessagesSquare {...icon} />} title="Chats" onClick={() => setPart('Chats')} />
        <Row icon={<Laptop {...icon} />} title="This computer" onClick={() => setPart('This computer')} />
        <Row icon={<Smartphone {...icon} />} title="Phones" onClick={() => setPart('Phones')} />
        <Row icon={<Keyboard {...icon} />} title="Keys" onClick={() => setPart('Keys')} />
        <Row
          icon={<DownloadCloud {...icon} />}
          title="Updates"
          value={
            update.availableUpdate ? (
              <span className="flex items-center gap-1.5 text-green-text">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-green" />
                {update.availableUpdate.version}
              </span>
            ) : (
              update.currentVersion
            )
          }
          onClick={() => setUpdateModalOpen(true)}
        />
      </div>
      <AnimatePresence>
        {part && (
          <Page key={part} inside title={part} onBack={() => setPart(null)}>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">{parts[part]}</div>
          </Page>
        )}
      </AnimatePresence>
    </>
  );
}

function Phones() {
  const account = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId));
  const { ask, unlinkAccount, showNotice, openLinking } = useLannerStore.getState();
  return (
    <>
      <Row icon={<Smartphone {...icon} />} title="Link another phone" detail="A second number, beside this one" onClick={() => openLinking()} />
      {account && (
        <div className="mt-2 border-t border-line pt-2">
          <Row
            danger
            icon={<Unlink {...icon} />}
            title="Unlink this phone"
            detail="Takes its chats off this computer"
            onClick={() =>
              ask({
                title: `Unlink ${account.displayName}?`,
                text: 'Its chats, files and backups are deleted from this computer. Everything stays on your phone.',
                action: 'Unlink',
                danger: true,
                run: () => unlinkAccount(account.id).catch(() => showNotice('Couldn’t unlink it. Are you online?')),
              })
            }
          />
        </div>
      )}
    </>
  );
}

function Look() {
  const theme = useLannerStore((s) => s.theme);
  const slowMo = useLannerStore((s) => s.slowMo);
  const { toggleTheme, toggleSlowMo } = useLannerStore.getState();
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiFont, setEmojiFont] = useState<string | null>(null);
  useEffect(() => void emojiFontName().then(setEmojiFont), []);
  return (
    <>
      <Row
        icon={<Moon {...icon} />}
        title="Dark theme"
        on={theme === 'obsidian'}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          toggleTheme({ x: box.right - 34, y: box.top + box.height / 2 });
        }}
      />
      <Row icon={<Smile {...icon} />} title="Emoji" value={emojiFont ? 'Your own file' : 'Computer’s own'} onClick={() => setEmojiOpen(true)} />
      <EmojiFont open={emojiOpen} name={emojiFont} onChange={setEmojiFont} onClose={() => setEmojiOpen(false)} />
      <Row icon={<Gauge {...icon} />} title="Slow animations" detail="Four times slower, to look at them closely" on={slowMo} onClick={toggleSlowMo} />
    </>
  );
}

function Notifications({ now, onChange }: { now: DesktopSettings; onChange: ChangeDesktop }) {
  return (
    <>
      <Row
        icon={<Bell {...icon} />}
        title="Notifications"
        detail="For new messages, except in muted chats"
        on={now.notify}
        onClick={() => void onChange({ notify: !now.notify })}
      />
      {now.notify && (
        <>
          <Row
            icon={<MessageSquareText {...icon} />}
            title="Show the message"
            detail={now.notifyText ? undefined : 'They only say who wrote'}
            on={now.notifyText}
            onClick={() => void onChange({ notifyText: !now.notifyText })}
          />
          {now.alongside !== undefined && (
            <Row
              icon={<CopyCheck {...icon} />}
              title="Notify beside Lanner too"
              detail={now.alongside ? 'While both run, you’re told twice' : 'While both run, only Lanner tells you'}
              on={now.alongside}
              onClick={() => void onChange({ alongside: !now.alongside })}
            />
          )}
          <NotifyLook now={now} onChange={onChange} />
        </>
      )}
    </>
  );
}

/** Lanner's own cards have its sound. Windows' notifications have theirs, and are set in Windows. */
const chimes = (now: DesktopSettings | null): now is DesktopSettings => Boolean(now?.notify && now.notifyStyle !== 'windows');

function Sounds({ now, onChange }: { now: DesktopSettings | null; onChange: ChangeDesktop }) {
  const sounds = useLannerStore((s) => s.sounds);
  const soundDelay = useLannerStore(soundDelayOf);
  const { setSound } = useLannerStore.getState();
  const [delayOpen, setDelayOpen] = useState(false);
  return (
    <>
      <Row icon={<Send {...icon} />} title="You send a message" on={sounds.sent} onClick={() => setSound('sent', !sounds.sent)} />
      <Row icon={<MessageCircle {...icon} />} title="You get one in the open chat" on={sounds.here} onClick={() => setSound('here', !sounds.here)} />
      <Row icon={<CircleAlert {...icon} />} title="One isn’t sent" on={sounds.failed} onClick={() => setSound('failed', !sounds.failed)} />
      {chimes(now) && <Row icon={<Bell {...icon} />} title="Notification" on={now.notifySound} onClick={() => void onChange({ notifySound: !now.notifySound })} />}
      <p className="px-3 pt-1 pb-3 text-[12px] leading-[18px] text-ink2">Several in a row are heard once, until somebody answers or five minutes pass. Muted chats make no sound.</p>
      {now && (
        <Row
          icon={<Volume1 {...icon} />}
          title="Quieter music for voice messages"
          detail="Other apps are turned down while one plays"
          on={now.quietOthers}
          onClick={() => void onChange({ quietOthers: !now.quietOthers })}
        />
      )}
      <Row icon={<Headphones {...icon} />} title="Sound delay" value={`${soundDelay} ms`} onClick={() => setDelayOpen(true)} />
      <SoundDelay open={delayOpen} onClose={() => setDelayOpen(false)} />
    </>
  );
}

function Privacy() {
  const { getQuiet, setQuiet, getHidden, setHidden } = useLannerStore.getState();
  const [quiet, flipQuiet] = useKept(getQuiet, setQuiet);
  const [hidden, flipHidden] = useKept(getHidden, setHidden);
  return (
    <>
      <Row icon={<EyeOff {...icon} />} title="Read quietly" detail="Others don’t see that you read their messages" on={quiet} onClick={flipQuiet} />
      <Row icon={<Ghost {...icon} />} title="Stay hidden" detail="Nobody sees you online or typing, and you don’t see them" on={hidden} onClick={flipHidden} />
    </>
  );
}

/** A switch the engine keeps. It turns at once, and back when it couldn't be saved. */
function useKept(get: () => Promise<boolean>, set: (on: boolean) => Promise<void>): [boolean, () => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    get().then(setOn, () => {});
  }, [get]);
  const flip = () => {
    setOn(!on);
    set(!on).catch(() => {
      setOn(on);
      useLannerStore.getState().showNotice('Couldn’t change it. Try again.');
    });
  };
  return [on, flip];
}

function Chats() {
  const voiceSpeed = useLannerStore((s) => s.voiceSpeeds.all);
  const demo = useLannerStore((s) => s.demo);
  const micReady = useLannerStore((s) => s.micReady);
  const { hasGifKey, setGifKey, showNotice, rehearseCall, setMicReady } = useLannerStore.getState();
  useEffect(() => useLannerStore.getState().findSpeaker(), []);
  const [speedAt, setSpeedAt] = useState<MenuPoint | null>(null);
  const [gifKey, setHasKey] = useState(false);
  const [gifOpen, setGifOpen] = useState(false);
  useEffect(() => {
    hasGifKey().then(setHasKey, () => {});
  }, [hasGifKey]);
  return (
    <>
      <Row
        icon={<AudioLines {...icon} />}
        title="Voice message speed"
        value={`${voiceSpeed}×`}
        onClick={(e) => setSpeedAt(pointBelow(e.currentTarget, e.detail === 0))}
      />
      <Menu at={speedAt} label="Voice message speed" onClose={() => setSpeedAt(null)}>
        {VOICE_SPEEDS.map((speed) => (
          <MenuChoice
            key={speed}
            one
            on={voiceSpeed === speed}
            onSelect={() => {
              setSpeedAt(null);
              useLannerStore.getState().setVoiceSpeedForAll(speed);
            }}
          >
            {speed}×
          </MenuChoice>
        ))}
      </Menu>
      <Row
        icon={<Mic {...icon} />}
        title="Keep the microphone ready"
        detail="Voice messages start at once. Windows shows it as in use while Lanner is in front."
        on={micReady}
        onClick={() => {
          if (micReady) return setMicReady(false);
          keepMicrophone(true).then(
            () => {
              // It works. The message box holds it from here (useReadyMicrophone)
              void keepMicrophone(false);
              setMicReady(true);
            },
            (error: unknown) => showNotice(whyNoMicrophone(error)),
          );
        }}
      />
      <Row icon={<ImagePlay {...icon} />} title="GIF search" value={gifKey ? 'On' : 'Needs a key'} onClick={() => setGifOpen(true)} />
      {createPortal(
        <Dialog open={gifOpen} onClose={() => setGifOpen(false)} title="GIF search" width={420}>
          <div className="px-6 pt-2 pb-6">
            {gifKey ? (
              <p className="flex items-center justify-between gap-3 text-[14px] text-ink">
                Your GIPHY key is saved on this computer.
                <button
                  type="button"
                  onClick={() => {
                    setGifKey(null).then(
                      () => setHasKey(false),
                      () => showNotice('Couldn’t remove the key. Try again.'),
                    );
                  }}
                  className="press focus-ring h-8 shrink-0 rounded-lg px-3 text-[13px] font-semibold text-danger hover:bg-hover"
                >
                  Remove
                </button>
              </p>
            ) : (
            <GifKey
              onSaved={() => {
                setHasKey(true);
                setGifOpen(false);
                showNotice('GIPHY key saved');
              }}
            />
            )}
          </div>
        </Dialog>,
        document.body,
      )}
      {demo && <Row icon={<PhoneIncoming {...icon} />} title="Try an incoming call" onClick={() => rehearseCall(false)} />}
    </>
  );
}

function ThisComputer({ now, onChange }: { now: DesktopSettings | null; onChange: ChangeDesktop }) {
  const setBackupModalOpen = useLannerStore((s) => s.setBackupModalOpen);
  return (
    <>
      {now && (
        <Row
          icon={<PanelBottomClose {...icon} />}
          title="Keep running when closed"
          detail="Lanner stays beside the clock and still gets messages"
          on={now.keepRunning}
          onClick={() => void onChange({ keepRunning: !now.keepRunning })}
        />
      )}
      <Row icon={<HardDriveDownload {...icon} />} title="Backups" onClick={() => setBackupModalOpen(true)} />
    </>
  );
}

function Keys() {
  return (
    <dl className="px-2.5 text-[14px]">
      {KEYS.map(([what, key]) => (
        <div key={what} className="flex min-h-9 items-center justify-between gap-3">
          <dt className="text-ink2">{what}</dt>
          <dd className="text-end text-ink">{key}</dd>
        </div>
      ))}
    </dl>
  );
}

const STYLES = { card: 'Card with reply', pill: 'Small pill', windows: 'Windows’ own' } as const;
const PLACES = { 'bottom-right': 'Bottom right', 'top-right': 'Top right', top: 'Top middle', 'bottom-left': 'Bottom left' } as const;
const SCREENS = { all: 'All of them', main: 'Only the main one' } as const;
const SECONDS: Array<[number, string]> = [[3, '3 seconds'], [6, '6 seconds'], [12, '12 seconds'], [0, 'Until closed']];

/** What notifications look like. Every choice shows one at once. */
function NotifyLook({ now, onChange }: { now: DesktopSettings; onChange: (change: Partial<DesktopSettings>) => Promise<boolean> }) {
  const placed = now.notifyPlace || (now.notifyStyle === 'pill' ? 'top' : 'bottom-right');
  const [open, setOpen] = useState<{ what: 'style' | 'place' | 'screens' | 'time'; at: MenuPoint } | null>(null);
  const choose = (change: Partial<DesktopSettings>) => {
    setOpen(null);
    void onChange(change).then((done) => {
      if (done) useLannerStore.getState().previewNotification().catch(() => {});
    });
  };
  const at = (what: 'style' | 'place' | 'screens' | 'time') => (open?.what === what ? open.at : null);
  const show = (what: 'style' | 'place' | 'screens' | 'time') => (e: React.MouseEvent<HTMLButtonElement>) =>
    setOpen({ what, at: pointBelow(e.currentTarget, e.detail === 0) });
  return (
    <>
      <Row icon={<AppWindow {...icon} />} title="Style" value={STYLES[now.notifyStyle]} onClick={show('style')} />
      <Menu at={at('style')} label="How notifications look" onClose={() => setOpen(null)}>
        {(Object.keys(STYLES) as Array<keyof typeof STYLES>).map((style) => (
          <MenuChoice key={style} one on={now.notifyStyle === style} onSelect={() => choose({ notifyStyle: style, notifyPlace: '' })}>
            {STYLES[style]}
          </MenuChoice>
        ))}
      </Menu>
      {now.notifyStyle !== 'windows' && (
        <>
          <Row icon={<Move {...icon} />} title="Place" value={PLACES[placed]} onClick={show('place')} />
          <Menu at={at('place')} label="Where notifications show" onClose={() => setOpen(null)}>
            {(Object.keys(PLACES) as Array<keyof typeof PLACES>).map((place) => (
              <MenuChoice key={place} one on={placed === place} onSelect={() => choose({ notifyPlace: place })}>
                {PLACES[place]}
              </MenuChoice>
            ))}
          </Menu>
          {now.screens > 1 && (
            <>
              <Row icon={<Monitor {...icon} />} title="Screens" value={SCREENS[now.notifyScreens]} onClick={show('screens')} />
              <Menu at={at('screens')} label="Which screens show notifications" onClose={() => setOpen(null)}>
                {(Object.keys(SCREENS) as Array<keyof typeof SCREENS>).map((which) => (
                  <MenuChoice key={which} one on={now.notifyScreens === which} onSelect={() => choose({ notifyScreens: which })}>
                    {SCREENS[which]}
                  </MenuChoice>
                ))}
              </Menu>
            </>
          )}
          <Row
            icon={<Timer {...icon} />}
            title="Stay for"
            value={SECONDS.find(([n]) => n === now.notifySeconds)?.[1] ?? `${now.notifySeconds} seconds`}
            onClick={show('time')}
          />
          <Menu at={at('time')} label="How long notifications stay" onClose={() => setOpen(null)}>
            {SECONDS.map(([n, words]) => (
              <MenuChoice key={n} one on={now.notifySeconds === n} onSelect={() => choose({ notifySeconds: n })}>
                {words}
              </MenuChoice>
            ))}
          </Menu>
        </>
      )}
    </>
  );
}

function Row({
  icon,
  title,
  detail,
  value,
  on,
  danger,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  /** Only where the name isn't enough. */
  detail?: string;
  /** What is chosen now. */
  value?: ReactNode;
  on?: boolean;
  danger?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const isSwitch = on !== undefined;
  return (
    <button
      type="button"
      role={isSwitch ? 'switch' : undefined}
      aria-checked={isSwitch ? on : undefined}
      onClick={onClick}
      className="focus-ring-in flex min-h-12 w-full items-center gap-4 rounded-xl px-3 py-2 text-start hover:bg-hover"
    >
      <span aria-hidden="true" className={danger ? 'text-danger' : 'text-ink2'}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[15px]', danger ? 'text-danger' : 'text-ink')}>{title}</span>
        {detail && <span className="block text-[12px] text-ink2">{detail}</span>}
      </span>
      {value !== undefined && <span className="min-w-0 truncate text-[14px] text-ink2 tabular-nums">{value}</span>}
      {isSwitch ? (
        <Switch on={on} />
      ) : (
        <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" className="-ms-2 shrink-0 text-ink3" />
      )}
    </button>
  );
}
