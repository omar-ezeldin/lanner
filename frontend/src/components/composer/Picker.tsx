import { Heart, HeartOff, History, VolumeX } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { EmojiGrid } from '@/components/composer/EmojiGrid';
import { GifSearch } from '@/components/composer/GifSearch';
import { Menu, MenuItem, type MenuPoint } from '@/components/ui/Menu';
import { favoriteStickers, setFavoriteSticker } from '@/lib/stickers';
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

/** Used lately, per account: one person's stickers are not the other's. */
const recentKey = (accountId: string | null) => `lanner.recent-stickers.${accountId ?? ''}`;
function recentIds(accountId: string | null): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(recentKey(accountId)) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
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
  const [tab, setTab] = useState<Tab>(lastTab);
  const [stickers, setStickers] = useState<ClipChoice[] | null>(null);
  const [favorites, setFavorites] = useState(() => favoriteStickers(accountId));
  const [menu, setMenu] = useState<{ at: MenuPoint; clip: ClipChoice } | null>(null);
  const [recent, setRecent] = useState(() => recentIds(accountId));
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

  const pick = (kind: ClipKind, clip: ClipChoice) => {
    if (kind === 'sticker') {
      try {
        const next = [clip.id, ...recentIds(accountId).filter((id) => id !== clip.id)].slice(0, 8);
        localStorage.setItem(recentKey(accountId), JSON.stringify(next));
      } catch {
        // Private window: no recent ones, nothing else is lost
      }
    }
    onClip(kind, clip);
  };
  const liked = (clip: ClipChoice) => favorites.some((f) => f.url === clip.url);
  // Favorites first, then the ones used lately
  const rank = (id: string) => (recent.includes(id) ? recent.indexOf(id) : recent.length);
  const sorted = stickers && [
    ...favorites,
    ...stickers.filter((c) => !liked(c)).sort((a, b) => rank(a.id) - rank(b.id)),
  ];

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
            <Clips list={sorted} none="No stickers yet" columns="grid-cols-3">
              {(clip) => (
                <button
                  key={clip.id}
                  type="button"
                  role="menuitem"
                  aria-label={`Send sticker: ${clip.label}${clip.soundUrl ? ', with sound' : ''}`}
                  title={clip.label}
                  onClick={() => pick('sticker', clip)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ at: { x: e.clientX, y: e.clientY }, clip });
                  }}
                  className="press relative aspect-square rounded-xl p-2 outline-none hover:bg-hover focus-visible:bg-hover"
                >
                  <img src={clip.url} alt="" draggable={false} className="h-full w-full object-contain" />
                  {clip.soundUrl && (
                    <VolumeX size={14} strokeWidth={2} aria-hidden="true" className="absolute right-1.5 bottom-1.5 text-ink2" />
                  )}
                  {liked(clip) && (
                    <Heart size={13} fill="currentColor" aria-label="Favorite" className="content-in absolute top-1.5 right-1.5 text-danger" />
                  )}
                </button>
              )}
            </Clips>
          </Panel>
          <Panel here={tab === 'gif'}>
            <GifSearch on={tab === 'gif'} onPick={(clip) => pick('gif', clip)} />
          </Panel>
        </div>
      </div>
      <Menu at={menu?.at ?? null} label="Sticker options" onClose={() => setMenu(null)}>
        {menu && (
          <>
            <MenuItem
              icon={liked(menu.clip) ? HeartOff : Heart}
              onSelect={() => {
                setFavorites(setFavoriteSticker(accountId, menu.clip, !liked(menu.clip)));
                setMenu(null);
              }}
            >
              {liked(menu.clip) ? 'Remove from favorites' : 'Add to favorites'}
            </MenuItem>
            {recent.includes(menu.clip.id) && (
              <MenuItem
                icon={History}
                onSelect={() => {
                  const next = recent.filter((id) => id !== menu.clip.id);
                  localStorage.setItem(recentKey(accountId), JSON.stringify(next));
                  setRecent(next);
                  setMenu(null);
                }}
              >
                Remove from recent
              </MenuItem>
            )}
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

function Clips({
  list,
  none,
  columns,
  children,
}: {
  list: ClipChoice[] | null;
  none: string;
  columns: string;
  children: (clip: ClipChoice) => ReactNode;
}) {
  if (list?.length === 0) return <p className="pt-24 text-center text-[14px] text-ink2">{none}</p>;
  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      <div className={cn('grid gap-1.5 p-1', columns)}>{list?.map(children)}</div>
    </div>
  );
}
