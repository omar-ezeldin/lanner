import { Heart, HeartOff, History, Info, VolumeX } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { EmojiGrid } from '@/components/composer/EmojiGrid';
import { GifSearch } from '@/components/composer/GifSearch';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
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
  const here = stickers?.filter((c) => !broken.has(c.id));
  const sections = here && [
    { name: 'Favorites', list: here.filter((c) => c.favorite) },
    {
      name: 'Recently used',
      list: here
        .filter((c) => !c.favorite && isRecent(c))
        .sort((a, b) => b.usedAt!.localeCompare(a.usedAt!))
        .slice(0, 24),
    },
  ];
  const above = new Set(sections?.flatMap((s) => s.list));
  sections?.push({ name: 'From your chats', list: here!.filter((c) => !above.has(c)) });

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
    <div className="w-[304px]">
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
            <EmojiGrid onPick={onEmoji} />
          </Panel>
          <Panel here={tab === 'sticker'}>
            {sections && sections.every((s) => !s.list.length) ? (
              <p className="px-6 pt-20 text-center text-[14px] text-ink2">
                Stickers you send and get show up here. Press one in a chat to save it.
              </p>
            ) : (
              <div className="h-full overflow-y-auto overscroll-contain">
                {sections?.map(
                  ({ name, list }) =>
                    list.length > 0 && (
                      <section key={name} aria-label={name} className="pb-2">
                        <h3 className="px-2 pt-2 pb-1 text-[12px] font-semibold text-ink2">{name}</h3>
                        <div className="grid grid-cols-4 gap-1 px-1">
                          {list.map((clip) => (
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
                              <img
                                src={clip.url}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                draggable={false}
                                // An old one may be gone from WhatsApp
                                onError={() => setBroken((all) => new Set(all).add(clip.id))}
                                className="h-full w-full object-contain"
                              />
                              {clip.soundUrl && (
                                <VolumeX size={14} strokeWidth={2} aria-hidden="true" className="absolute right-1 bottom-1 text-ink2" />
                              )}
                            </button>
                          ))}
                        </div>
                      </section>
                    ),
                )}
              </div>
            )}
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
            {isRecent(menu.clip) && !menu.clip.favorite && (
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
    <div inert={!here} className="h-[272px] w-full shrink-0">
      {children}
    </div>
  );
}
