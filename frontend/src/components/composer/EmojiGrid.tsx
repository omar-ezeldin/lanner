import { Bus, Cat, Flag, Hash, History, Lightbulb, Pizza, Search, Smile, ThumbsUp, Volleyball, type LucideIcon } from 'lucide-react';
import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { Caret } from '@/components/ui/Caret';
import { cn } from '@/lib/cn';
import { inSkin, keepSkin, keptSkin, loadEmojiList } from '@/lib/emojiList';
import { noteEmoji, recentEmoji } from '@/lib/recentEmoji';
import { findEmoji, type EmojiList } from '@/lib/suggest';

const GROUPS: Array<[name: string, icon: LucideIcon]> = [
  ['Smileys', Smile],
  ['Hands and people', ThumbsUp],
  ['Animals and nature', Cat],
  ['Food and drink', Pizza],
  ['Travel and places', Bus],
  ['Activities', Volleyball],
  ['Objects', Lightbulb],
  ['Signs', Hash],
  ['Flags', Flag],
];
const LATELY = 'Used lately';
const COLUMNS = 8;
const SKINS = ['Yellow', 'Light', 'Medium light', 'Medium', 'Medium dark', 'Dark'];

/** Has its own size in a menu; `fill` takes that of the panel it is in. */
export function EmojiGrid({ onPick, fill = false }: { onPick: (emoji: string) => void; fill?: boolean }) {
  const [recent] = useState(recentEmoji);
  const [list, setList] = useState<EmojiList | null>(null);
  /** All groups at once are 1900 buttons: the first ones open the window, the rest comes right after. */
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const [skin, setSkin] = useState(keptSkin);
  const [skins, setSkins] = useState(false);
  const [at, setAt] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let gone = false;
    loadEmojiList().then(
      (l) => {
        if (gone) return;
        setList(l);
        startTransition(() => setAll(true));
      },
      () => {},
    );
    // After the menu took the focus for itself
    const frame = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(frame);
      gone = true;
    };
  }, []);

  const groups = useMemo(() => {
    const out: Array<{ name: string; icon: LucideIcon; list: EmojiList }> = GROUPS.map(([name, icon]) => ({ name, icon, list: [] }));
    for (const one of list ?? []) out[one[3] ?? 0]?.list.push(one);
    return out;
  }, [list]);
  const found = useMemo(() => {
    const text = query.trim().replace(/\s+/g, '_');
    if (!text || !list) return null;
    const known = new Map(list.map((one) => [one[0], one]));
    return findEmoji(list, text, recent, 64).map((hit) => known.get(hit.emoji)!);
  }, [list, query, recent]);

  const pick = (emoji: string) => {
    noteEmoji(emoji);
    onPick(emoji);
  };
  const section = (name: string, entries: Array<[emoji: string, title?: string]>) => (
    <section
      key={name}
      aria-label={name}
      data-group={name}
      // Only what can be seen is laid out and drawn
      style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${28 + Math.ceil(entries.length / COLUMNS) * 36}px` }}
    >
      <h3 className="h-7 px-1.5 pt-2 text-[12px] leading-4 font-semibold text-ink2">{name}</h3>
      <Cells entries={entries} onPick={pick} />
    </section>
  );
  const drawn = (part: EmojiList): Array<[string, string]> =>
    part.map(([emoji, names, , , takesSkin]) => [takesSkin ? inSkin(emoji, skin) : emoji, names.split(' ')[0]!.replace(/_/g, ' ')]);
  const tabs: Array<[string, LucideIcon]> = [...(recent.length > 0 ? [[LATELY, History] as [string, LucideIcon]] : []), ...GROUPS];
  const here = at || tabs[0]![0];

  const onScroll = () => {
    const box = area.current;
    if (!box) return;
    let name = '';
    for (const el of box.querySelectorAll<HTMLElement>('[data-group]')) if (el.offsetTop - box.offsetTop <= box.scrollTop + 20) name = el.dataset.group!;
    setAt(name);
  };
  const goTo = (name: string) => {
    setQuery('');
    setAll(true);
    // After a search the groups have to be there first
    let tries = 3;
    const land = () => {
      const el = area.current?.querySelector<HTMLElement>(`[data-group="${name}"]`);
      if (el && area.current) area.current.scrollTop = el.offsetTop - area.current.offsetTop;
      setAt(name);
      // What wasn't laid out yet may turn out a little higher than it said
      if (--tries) requestAnimationFrame(land);
    };
    requestAnimationFrame(land);
  };

  return (
    <div className={cn('flex flex-col', fill ? 'h-full' : 'h-[336px] w-[304px]')}>
      <div className="mb-1 flex shrink-0 items-center gap-1">
        {skins ? (
          <div role="group" aria-label="Skin colour" className="content-in flex h-9 flex-1 items-center justify-between">
            {SKINS.map((name, i) => (
              <button
                key={name}
                type="button"
                aria-label={name}
                title={name}
                aria-pressed={i === skin}
                onClick={() => {
                  keepSkin(i);
                  setSkin(i);
                  setSkins(false);
                }}
                className={cn('press focus-ring-in flex h-9 w-9 items-center justify-center rounded-lg text-[21px] leading-none hover:bg-hover', i === skin && 'bg-inset')}
              >
                {inSkin('✋', i)}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="relative min-w-0 flex-1">
              <Search size={16} strokeWidth={1.75} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink2" />
              <input
                ref={field}
                value={query}
                dir="auto"
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (area.current) area.current.scrollTop = 0;
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing || !found?.[0]) return;
                  e.preventDefault();
                  pick(drawn(found)[0]![0]);
                }}
                aria-label="Search emoji"
                placeholder="Search emoji"
                autoComplete="off"
                spellCheck={false}
                className="focus-ring-in h-9 w-full rounded-[10px] bg-inset ps-9 pe-3 text-[14px] text-ink placeholder:text-ink3"
              />
              <Caret />
            </div>
            <button
              type="button"
              aria-label={`Skin colour: ${SKINS[skin]}`}
              title="Skin colour"
              onClick={() => setSkins(true)}
              className="press focus-ring-in flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[19px] leading-none hover:bg-hover"
            >
              {inSkin('✋', skin)}
            </button>
          </>
        )}
      </div>
      <div ref={area} onScroll={found ? undefined : onScroll} data-cols={COLUMNS} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {found ? (
          found.length > 0 ? (
            <Cells entries={drawn(found)} onPick={pick} />
          ) : (
            <p className="px-4 pt-20 text-center text-[14px] text-ink2">No emoji for “{query.trim()}”</p>
          )
        ) : (
          <>
            {recent.length > 0 && section(LATELY, recent.map((emoji) => [emoji]))}
            {list && groups.slice(0, all ? undefined : 1).map((g) => section(g.name, drawn(g.list)))}
          </>
        )}
      </div>
      <div role="group" aria-label="Groups" className="mt-1 flex shrink-0 justify-between border-t border-line pt-1">
        {tabs.map(([name, Icon]) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={!found && here === name}
            onClick={() => goTo(name)}
            className={cn('press focus-ring-in flex h-8 min-w-0 flex-1 items-center justify-center rounded-lg hover:bg-hover', !found && here === name ? 'text-green-text' : 'text-ink2')}
          >
            <Icon size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}

function Cells({ entries, onPick }: { entries: Array<[emoji: string, title?: string]>; onPick: (emoji: string) => void }) {
  return (
    <div className="grid grid-cols-8">
      {entries.map(([emoji, title]) => (
        <button
          key={emoji}
          type="button"
          role="menuitem"
          aria-label={title ? `${emoji} ${title}` : emoji}
          title={title}
          onClick={() => onPick(emoji)}
          className="press flex h-9 items-center justify-center rounded-lg text-[21px] leading-none outline-none hover:bg-hover focus-visible:bg-hover"
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}
