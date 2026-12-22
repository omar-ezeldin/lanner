import { Archive, CircleDashed, Megaphone, MessageCircle, PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-react';
import { Moon, Sun } from 'lucide-react';
import { LannerMark } from '@/components/LannerMark';
import { useEffect } from 'react';
import { hasNews } from '@/components/status/StatusPage';
import { Avatar } from '@/components/ui/Avatar';
import { Count } from '@/components/ui/Count';
import { IconButton } from '@/components/ui/IconButton';
import { Swap } from '@/components/ui/Swap';
import { cn } from '@/lib/cn';
import { useLannerStore } from '@/store/useLannerStore';

export type ListPage = 'chats' | 'status' | 'channels' | 'archive' | 'settings' | 'new' | 'group';

interface RailProps {
  page: ListPage;
  onPage: (page: ListPage) => void;
}

const PAGES = [
  { id: 'chats', label: 'Chats', icon: MessageCircle },
  { id: 'status', label: 'Status', icon: CircleDashed },
  { id: 'channels', label: 'Channels', icon: Megaphone },
  { id: 'archive', label: 'Archived chats', icon: Archive },
] as const;

export function Rail({ page, onPage }: RailProps) {
  const accounts = useLannerStore((s) => s.accounts);
  const activeAccountId = useLannerStore((s) => s.activeAccountId);
  const switchAccount = useLannerStore((s) => s.switchAccount);
  const theme = useLannerStore((s) => s.theme);
  const toggleTheme = useLannerStore((s) => s.toggleTheme);
  const listHidden = useLannerStore((s) => s.listHidden);
  const setListHidden = useLannerStore((s) => s.setListHidden);
  const newStatus = useLannerStore((s) => s.statuses.some(hasNews));
  const refreshStatuses = useLannerStore((s) => s.refreshStatuses);
  useEffect(() => {
    if (activeAccountId) void refreshStatuses().catch(() => {});
  }, [activeAccountId, refreshStatuses]);
  const updateReady = useLannerStore((s) => s.updateState.availableUpdate !== null);

  const open = (next: ListPage) => {
    if (listHidden) setListHidden(false);
    onPage(next);
  };
  const at = PAGES.findIndex((p) => p.id === ((page === 'new' || page === 'group') ? 'chats' : page));

  return (
    <nav
      aria-label="Accounts and sections"
      className="relative z-30 flex w-[60px] shrink-0 flex-col items-center gap-1 bg-rail pt-2.5 pb-2.5"
    >
      <span title="Lanner" className="mb-2.5 flex h-10 w-10 items-center justify-center text-ink">
        <LannerMark size={32} />
      </span>
      <div className="relative flex flex-col gap-1">
        {/* The mark travels between the sections */}
        <span
          aria-hidden="true"
          className="travel absolute inset-x-0 top-0 h-10 rounded-full bg-active"
          style={{
            transform: `translateY(${Math.max(0, at) * 44}px) scale(${at === -1 ? 0.6 : 1})`,
            opacity: at === -1 ? 0 : 1,
          }}
        />
        {PAGES.map(({ id, label, icon: Icon }) => (
          <IconButton
            key={id}
            label={id === 'status' && newStatus ? 'Status, something new' : label}
            aria-current={page === id ? 'page' : undefined}
            on={page === id}
            onClick={() => open(id)}
            className="relative hover:bg-transparent"
          >
            <Icon size={21} strokeWidth={1.75} aria-hidden="true" />
            {id === 'status' && newStatus && <span className="content-in absolute top-2 right-2 h-2 w-2 rounded-full bg-green ring-2 ring-rail" />}
          </IconButton>
        ))}
      </div>

      <div className="mt-auto flex flex-col items-center gap-1">
        <IconButton
          label={listHidden ? 'Show the chat list (Ctrl B)' : 'Hide the chat list (Ctrl B)'}
          onClick={() => setListHidden(!listHidden)}
          className="max-[760px]:hidden"
        >
          <Swap id={listHidden ? 'open' : 'close'}>
            {listHidden ? (
              <PanelLeftOpen size={20} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={20} strokeWidth={1.75} aria-hidden="true" />
            )}
          </Swap>
        </IconButton>
        <IconButton
          label={theme === 'obsidian' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            toggleTheme({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
          }}
        >
          <Swap id={theme} turn={60}>
            {theme === 'obsidian' ? (
              <Sun size={20} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Moon size={20} strokeWidth={1.75} aria-hidden="true" />
            )}
          </Swap>
        </IconButton>
        <IconButton
          label={updateReady ? 'Settings, an update is ready' : 'Settings'}
          aria-current={page === 'settings' ? 'page' : undefined}
          on={page === 'settings'}
          onClick={() => open(page === 'settings' ? 'chats' : 'settings')}
          className="relative"
        >
          <Settings
            size={20}
            strokeWidth={1.75}
            aria-hidden="true"
            className="travel"
            style={{ transform: page === 'settings' ? 'rotate(60deg)' : 'none' }}
          />
          {updateReady && (
            <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-green ring-2 ring-rail" />
          )}
        </IconButton>

        <div role="group" aria-label="Accounts" className="mt-2 flex flex-col gap-2">
          {accounts.map((account) => {
            const active = account.id === activeAccountId;
            return (
              <button
                key={account.id}
                type="button"
                aria-label={`${account.label} account, ${account.displayName}`}
                aria-pressed={active}
                title={`${account.label}, ${account.phoneNumber}`}
                onClick={() => {
                  if (!active) void switchAccount(account.id);
                  open('chats');
                }}
                className="press focus-ring relative rounded-full"
              >
                <span
                  aria-hidden="true"
                  className="travel absolute -inset-1 rounded-full border-2 border-green"
                  style={{ transform: active ? 'none' : 'scale(0.8)', opacity: active ? 1 : 0 }}
                />
                <Avatar
                  name={account.label}
                  seed={account.id}
                  url={account.avatarUrl}
                  size={36}
                  className={cn('fade', !active && 'opacity-70')}
                />
                {!active && (
                  <span className="absolute -top-1.5 -right-2 scale-90">
                    <Count value={account.unreadTotal} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
