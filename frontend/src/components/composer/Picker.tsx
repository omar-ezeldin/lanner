import { Heart, HeartOff, History, Info, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { askForSticker } from '@/transport/stickerFile';
import { EmojiGrid } from '@/components/composer/EmojiGrid';
import { GifSearch } from '@/components/composer/GifSearch';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { stickerPicture } from '@/lib/stickerPicture';
import { cn } from '@/lib/cn';
import { useLannerStore } from '@/store/useLannerStore';
import type { ClipChoice } from '@/transport';

export type ClipKind = 'sticker' | 'gif';
type Tab = 'emoji' | ClipKind;

const TABS: Array<[Tab, string]> = [
  ['emoji', 'Emoji'],
  ['sticker', 'Stickers'],
  ['gif', 'GIFs'],
];
// It opens where it was left
let lastTab: Tab = 'emoji';

type Shelf = 'recent' | 'favorites' | 'chats';
const SHELVES: Array<[Shelf, string]> = [
  ['recent', 'Recent'],
  ['favorites', 'Favorites'],
  ['chats', 'From chats'],
];
const EMPTY: Record<Shelf, string> = {
  recent: 'Stickers you send show up here.',
  favorites: 'No favorites yet. Right-click a sticker, or press one in a chat, to save it.',
  chats: 'Stickers people send you show up here.',
};
let lastShelf: Shelf | null = null;

/** Taken out of "Recently used": they come back when they are sent again. */
const hiddenKey = (accountId: string | null) => `lanner.not-recent.${accountId ?? ''}`;
function notRecent(accountId: string | null): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(hiddenKey(accountId)) ?? '{}');
    return saved && typeof saved === 'object' ? (saved as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** WhatsApp may have deleted an old one. The phone is asked for it then, which can take a while. */
const ASK_AGAIN_MS = [3000, 6000, 12_000, 25_000];

function Picture({ url, onGone }: { url: string; onGone: () => void }) {
  const [asked, setAsked] = useState(0);
  const [here, setHere] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const src = stickerPicture(url)!;
  const failed = () => {
    const wait = ASK_AGAIN_MS[asked];
    if (wait === undefined || !url.startsWith('/api/')) return onGone();
    void askForSticker(src).then((is) => {
      if (is === 'gone') onGone();
      else timer.current = window.setTimeout(() => setAsked(asked + 1), is === 'here' ? 0 : wait);
    });
  };
  return (
    <>
      <span aria-hidden="true" className="fade absolute inset-1.5 rounded-xl bg-inset" style={{ opacity: here ? 0 : 1 }} />
      <img
        src={asked ? `${src}&asked=${asked}` : src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={() => setHere(true)}
        onError={failed}
        className={cn('fade relative h-full w-full object-contain', !here && 'opacity-0')}
      />
    </>
  );
}

/** Emoji, stickers and GIFs lie side by side; the row slides from one to the next. */
export function Picker({
  onEmoji,
  onClip,
}: {
  onEmoji: (emoji: string) => void;
  onClip: (kind: ClipKind, clip: ClipChoice) => void;
}) {
  const accountId = useLannerStore((s) => s.activeAccountId);
  const listStickers = useLannerStore((s) => s.listStickers);
  const { setStickerFavorite, setStickerCard, showNotice } = useLannerStore.getState();
  const [tab, setTab] = useState<Tab>(lastTab);
  const [stickers, setStickers] = useState<ClipChoice[] | null>(null);
  const [hidden, setHidden] = useState(() => notRecent(accountId));
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = useState<Shelf | null>(lastShelf);
  const [menu, setMenu] = useState<{ at: MenuPoint; clip: ClipChoice } | null>(null);
  const at = TABS.findIndex(([id]) => id === tab);

  useEffect(() => {
    let gone = false;
    void listStickers()
      .catch(() => [])
      .then((list) => !gone && setStickers(list));
    return () => {
      gone = true;
    };
  }, [listStickers]);

  const isRecent = (c: ClipChoice) => c.usedAt !== undefined && c.usedAt > (hidden[c.id] ?? '');
  const lists: Record<Shelf, ClipChoice[]> | null = stickers && {
    recent: stickers.filter(isRecent).sort((a, b) => b.usedAt!.localeCompare(a.usedAt!)).slice(0, 32),
    favorites: stickers.filter((c) => c.favorite),
    chats: stickers.filter((c) => !c.favorite && !isRecent(c)),
  };
  // The first one with something in it, until one is chosen
  const shelf = chosen ?? SHELVES.find(([id]) => lists?.[id].length)?.[0] ?? 'recent';
  const here = lists?.[shelf].filter((c) => !broken.has(c.id));
  const missing = lists ? lists[shelf].length - here!.length : 0;

  const favorite = async (clip: ClipChoice) => {
    const on = !clip.favorite;
    const set = (to: boolean) => setStickers((all) => all && all.map((c) => (c.id === clip.id ? { ...c, favorite: to } : c)));
    set(on);
    try {
      await setStickerFavorite(clip.id, on);
    } catch {
      set(!on);
      showNotice(on ? 'This sticker couldn’t be saved' : 'This sticker couldn’t be removed');
    }
  };

  return (
    <div className="w-[344px]">
      <div className="relative mb-1 grid grid-cols-3 rounded-[10px] bg-inset p-0.5">
        <span
          aria-hidden="true"
          className="travel absolute inset-y-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-lg bg-hover"
          style={{ transform: `translateX(${at * 100}%)` }}
        />
        {TABS.map(([id, name]) => (
          <button
            key={id}
            type="button"
            role="menuitemradio"
            aria-checked={id === tab}
            onClick={() => {
              lastTab = id;
              setTab(id);
            }}
            className={cn(
              'focus-ring-in relative h-8 rounded-lg text-[13px] font-semibold',
              id === tab ? 'text-ink' : 'text-ink2 hover:text-ink',
            )}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="overflow-hidden">
        <div className="travel flex" style={{ transform: `translateX(${at * -100}%)` }}>
          <Panel here={tab === 'emoji'}>
            <EmojiGrid fill onPick={onEmoji} />
          </Panel>
          <Panel here={tab === 'sticker'}>
            <div className="flex h-full flex-col">
              <div role="group" aria-label="Which stickers" className="mb-1.5 flex shrink-0 gap-1">
                {SHELVES.map(([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={id === shelf}
                    onClick={() => {
                      lastShelf = id;
                      setChosen(id);
                    }}
                    className={cn(
                      'press focus-ring-in h-9 rounded-full px-3.5 text-[13px] font-semibold',
                      id === shelf ? 'bg-green-soft text-green-text' : 'text-ink2 hover:bg-hover hover:text-ink',
                    )}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <div key={shelf} className="content-in min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {here && here.length > 0 && (
                  <section aria-label={SHELVES.find(([id]) => id === shelf)![1]} className="grid grid-cols-4 gap-1">
                    {here.map((clip) => (
                      <button
                        key={clip.id}
                        type="button"
                        role="menuitem"
                        aria-label={`Send sticker: ${clip.label}${clip.soundUrl ? ', with sound' : ''}`}
                        title={clip.label === 'Sticker' ? undefined : clip.label}
                        onClick={() => onClip('sticker', clip)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setMenu({ at: { x: e.clientX, y: e.clientY }, clip });
                        }}
                        className="press relative aspect-square rounded-xl p-1.5 outline-none hover:bg-hover focus-visible:bg-hover"
                      >
                        <Picture url={clip.url} onGone={() => setBroken((all) => new Set(all).add(clip.id))} />
                        {clip.soundUrl && (
                          <span aria-hidden="true" className="absolute right-0.5 bottom-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white">
                            <Volume2 size={12} strokeWidth={2} />
                          </span>
                        )}
                      </button>
                    ))}
                  </section>
                )}
                {lists && !lists[shelf].length && <p className="px-8 pt-20 text-center text-[14px] text-ink2">{EMPTY[shelf]}</p>}
                {missing > 0 && (
                  <div className={cn('px-6 text-center text-[13px] text-ink2', here!.length ? 'py-3' : 'pt-20')}>
                    <p>{missing === 1 ? '1 sticker couldn’t be loaded.' : `${missing} stickers couldn’t be loaded.`}</p>
                    <button type="button" onClick={() => setBroken(new Set())} className="press focus-ring mt-1 h-8 rounded-lg px-3 font-semibold text-green-text hover:bg-hover">
                      Try again
                    </button>
                  </div>
                )}
              </div>
            </div>
          </Panel>
          <Panel here={tab === 'gif'}>
            <GifSearch on={tab === 'gif'} onPick={(clip) => onClip('gif', clip)} />
          </Panel>
        </div>
      </div>
      <Menu at={menu?.at ?? null} label="Sticker options" onClose={() => setMenu(null)}>
        {menu && (
          <>
            <MenuItem
              icon={menu.clip.favorite ? HeartOff : Heart}
              onSelect={() => {
                void favorite(menu.clip);
                setMenu(null);
              }}
            >
              {menu.clip.favorite ? 'Remove from favorites' : 'Save to favorites'}
            </MenuItem>
            {isRecent(menu.clip) && (
              <MenuItem
                icon={History}
                onSelect={() => {
                  const next = { ...hidden, [menu.clip.id]: menu.clip.usedAt! };
                  try {
                    localStorage.setItem(hiddenKey(accountId), JSON.stringify(next));
                  } catch {
                    // Private window: it lasts until the picker closes
                  }
                  setHidden(next);
                  setMenu(null);
                }}
              >
                Remove from recent
              </MenuItem>
            )}
            <MenuItem
              icon={Info}
              onSelect={() => {
                setMenu(null);
                setStickerCard({ id: menu.clip.id, url: menu.clip.url, label: menu.clip.label });
              }}
            >
              Name and maker
            </MenuItem>
          </>
        )}
      </Menu>
    </div>
  );
}

function Panel({ here, children }: { here: boolean; children: ReactNode }) {
  return (
    <div inert={!here} className="h-[376px] w-full shrink-0">
      {children}
    </div>
  );
}
