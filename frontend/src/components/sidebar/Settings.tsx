import { AudioLines, Bell, ChevronRight, DownloadCloud, EyeOff, Ghost, Gauge, HardDriveDownload, ImagePlay, MessageSquareText, PanelBottomClose, PhoneIncoming, Moon, Smartphone, Smile, Unlink } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GifKey } from '@/components/composer/GifKey';
import { EmojiFont } from '@/components/modals/EmojiFont';
import { Avatar } from '@/components/ui/Avatar';
import { Dialog } from '@/components/ui/Dialog';
import { Switch } from '@/components/ui/Switch';
import { Menu, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { MenuChoice } from '@/components/ui/SubMenu';
import { emojiFontName } from '@/lib/emojiFont';
import { useLannerStore, VOICE_SPEEDS } from '@/store/useLannerStore';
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

export function Settings() {
  const account = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId));
  const theme = useLannerStore((s) => s.theme);
  const toggleTheme = useLannerStore((s) => s.toggleTheme);
  const slowMo = useLannerStore((s) => s.slowMo);
  const toggleSlowMo = useLannerStore((s) => s.toggleSlowMo);
  const update = useLannerStore((s) => s.updateState);
  const setBackupModalOpen = useLannerStore((s) => s.setBackupModalOpen);
  const setUpdateModalOpen = useLannerStore((s) => s.setUpdateModalOpen);

  const voiceSpeed = useLannerStore((s) => s.voiceSpeeds.all);
  const [speedAt, setSpeedAt] = useState<MenuPoint | null>(null);
  const hasGifKey = useLannerStore((s) => s.hasGifKey);
  const rehearseCall = useLannerStore((s) => s.rehearseCall);
  const demo = useLannerStore((s) => s.demo);
  const getQuiet = useLannerStore((s) => s.getQuiet);
  const setQuiet = useLannerStore((s) => s.setQuiet);
  const getHidden = useLannerStore((s) => s.getHidden);
  const setHidden = useLannerStore((s) => s.setHidden);
  const openLinking = useLannerStore((s) => s.openLinking);
  const unlinkAccount = useLannerStore((s) => s.unlinkAccount);
  const ask = useLannerStore((s) => s.ask);
  const [quiet, setQuietShown] = useState(true);
  useEffect(() => {
    getQuiet().then(setQuietShown, () => {});
  }, [getQuiet]);
  const [hidden, setHiddenShown] = useState(true);
  useEffect(() => {
    getHidden().then(setHiddenShown, () => {});
  }, [getHidden]);
  const setGifKey = useLannerStore((s) => s.setGifKey);
  const showNotice = useLannerStore((s) => s.showNotice);
  const [gifKey, setHasKey] = useState(false);
  const [gifOpen, setGifOpen] = useState(false);
  const { getDesktopSettings, setDesktopSettings } = useLannerStore.getState();
  const [desktop, setDesktopShown] = useState<DesktopSettings | null>(null);
  useEffect(() => void getDesktopSettings().then(setDesktopShown, () => {}), [getDesktopSettings]);
  const setDesktop = (change: Partial<DesktopSettings>) => {
    if (!desktop) return;
    setDesktopShown({ ...desktop, ...change });
    setDesktopSettings(change).catch(() => {
      setDesktopShown(desktop);
      showNotice('Couldn’t change it. Try again.');
    });
  };
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiFont, setEmojiFont] = useState<string | null>(null);
  useEffect(() => void emojiFontName().then(setEmojiFont), []);
  useEffect(() => {
    hasGifKey().then(setHasKey, () => {});
  }, [hasGifKey]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">
      {account && (
        <div className="flex items-center gap-3.5 px-2.5 py-3">
          <Avatar name={account.label} seed={account.id} url={account.avatarUrl} size={56} />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-ink">{account.displayName}</p>
            <p className="text-[14px] text-ink2 tabular-nums" dir="ltr">
              {account.phoneNumber}
            </p>
          </div>
        </div>
      )}
      <Row
        icon={<Moon size={20} strokeWidth={1.75} />}
        title="Dark theme"
        on={theme === 'obsidian'}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          toggleTheme({ x: box.right - 34, y: box.top + box.height / 2 });
        }}
      />
      <Row
        icon={<Gauge size={20} strokeWidth={1.75} />}
        title="Slow animations"
        detail="Four times slower, to look at them closely"
        on={slowMo}
        onClick={toggleSlowMo}
      />
      <Row
        icon={<AudioLines size={20} strokeWidth={1.75} />}
        title="Voice message speed"
        detail={`${voiceSpeed}× for all, except the ones you set yourself`}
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
        icon={<EyeOff size={20} strokeWidth={1.75} />}
        title="Read quietly"
        detail="Others don’t see that you read their messages"
        on={quiet}
        onClick={() => {
          setQuietShown(!quiet);
          setQuiet(!quiet).catch(() => {
            setQuietShown(quiet);
            showNotice('Couldn’t change it. Try again.');
          });
        }}
      />
      <Row
        icon={<Ghost size={20} strokeWidth={1.75} />}
        title="Stay hidden"
        detail="Nobody sees you online or typing, and you don’t see them"
        on={hidden}
        onClick={() => {
          setHiddenShown(!hidden);
          setHidden(!hidden).catch(() => {
            setHiddenShown(hidden);
            showNotice('Couldn’t change it. Try again.');
          });
        }}
      />
      {desktop && (
        <>
          <Row
            icon={<Bell size={20} strokeWidth={1.75} />}
            title="Notifications"
            detail="For new messages, except in muted chats"
            on={desktop.notify}
            onClick={() => setDesktop({ notify: !desktop.notify })}
          />
          {desktop.notify && (
            <Row
              icon={<MessageSquareText size={20} strokeWidth={1.75} />}
              title="Show the message"
              detail={desktop.notifyText ? 'Notifications show what was written' : 'Notifications only show who wrote'}
              on={desktop.notifyText}
              onClick={() => setDesktop({ notifyText: !desktop.notifyText })}
            />
          )}
          <Row
            icon={<PanelBottomClose size={20} strokeWidth={1.75} />}
            title="Keep running when closed"
            detail="Lanner stays beside the clock and still gets messages"
            on={desktop.keepRunning}
            onClick={() => setDesktop({ keepRunning: !desktop.keepRunning })}
          />
        </>
      )}
      <Row
        icon={<HardDriveDownload size={20} strokeWidth={1.75} />}
        title="Backups"
        detail="Save your chats on this computer"
        onClick={() => setBackupModalOpen(true)}
      />
      <Row
        icon={<Smile size={20} strokeWidth={1.75} />}
        title="Emoji"
        detail={emojiFont ? 'From your own file' : 'Your computer’s own'}
        onClick={() => setEmojiOpen(true)}
      />
      <EmojiFont open={emojiOpen} name={emojiFont} onChange={setEmojiFont} onClose={() => setEmojiOpen(false)} />
      <Row
        icon={<ImagePlay size={20} strokeWidth={1.75} />}
        title="GIF search"
        detail={gifKey ? 'Your GIPHY key is saved' : 'Needs a free GIPHY key'}
        onClick={() => setGifOpen(true)}
      />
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
      <Row
        icon={<DownloadCloud size={20} strokeWidth={1.75} />}
        title="Updates"
        detail={
          update.availableUpdate
            ? `Version ${update.availableUpdate.version} is ready`
            : `Version ${update.currentVersion}`
        }
        onClick={() => setUpdateModalOpen(true)}
      />
      {demo && (
        <Row
          icon={<PhoneIncoming size={20} strokeWidth={1.75} />}
          title="Try an incoming call"
          detail="Demo: somebody from the list rings you"
          onClick={() => rehearseCall(false)}
        />
      )}
      <Row
        icon={<Smartphone size={20} strokeWidth={1.75} />}
        title="Link another phone"
        detail="A second number, beside this one"
        onClick={() => openLinking()}
      />
      {account && (
        <Row
          icon={<Unlink size={20} strokeWidth={1.75} />}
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
      )}
      <h2 className="px-2.5 pt-5 pb-1.5 text-[12px] font-semibold text-green-text">Keys</h2>
      <dl className="px-2.5 text-[14px]">
        {KEYS.map(([what, key]) => (
          <div key={what} className="flex h-8 items-center justify-between gap-3">
            <dt className="text-ink2">{what}</dt>
            <dd className="text-ink">{key}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Row({
  icon,
  title,
  detail,
  on,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  detail?: string;
  on?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const isSwitch = on !== undefined;
  return (
    <button
      type="button"
      role={isSwitch ? 'switch' : undefined}
      aria-checked={isSwitch ? on : undefined}
      onClick={onClick}
      className="focus-ring-in flex min-h-14 w-full items-center gap-4 rounded-xl px-3 py-2 text-start hover:bg-hover"
    >
      <span aria-hidden="true" className="text-ink2">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] text-ink">{title}</span>
        {detail && <span className="block text-[12px] text-ink2">{detail}</span>}
      </span>
      {isSwitch ? (
        <Switch on={on} />
      ) : (
        <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" className="text-ink3" />
      )}
    </button>
  );
}
