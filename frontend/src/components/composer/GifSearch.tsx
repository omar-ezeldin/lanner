import { Search } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GifKey } from '@/components/composer/GifKey';
import { Caret } from '@/components/ui/Caret';
import { cn } from '@/lib/cn';
import { useLannerStore } from '@/store/useLannerStore';
import type { ClipChoice, GifPage, TransportErrorCode } from '@/transport';

const REST_MS = 300;

/** Two columns, each new one under the shorter: a long list never moves what is there. */
function columns(clips: ClipChoice[]): [ClipChoice[], ClipChoice[]] {
  const out: [ClipChoice[], ClipChoice[]] = [[], []];
  const tall = [0, 0];
  for (const clip of clips) {
    const i = tall[0]! <= tall[1]! ? 0 : 1;
    out[i]!.push(clip);
    tall[i]! += clip.height / clip.width + 0.04;
  }
  return out;
}

export function GifSearch({ on, onPick }: { on: boolean; onPick: (clip: ClipChoice) => void }) {
  const searchGifs = useLannerStore((s) => s.searchGifs);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<GifPage | null>(null);
  const [error, setError] = useState<TransportErrorCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [askKey, setAskKey] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  /** Only the answer to the newest question counts. */
  const asked = useRef(0);

  const load = useCallback(
    async (words: string, after?: GifPage) => {
      const mine = ++asked.current;
      setBusy(true);
      setError(null);
      try {
        const next = await searchGifs(words, after?.nextCursor);
        if (mine !== asked.current) return;
        const known = new Set(after?.items.map((c) => c.id));
        setPage(after ? { ...next, items: [...after.items, ...next.items.filter((c) => !known.has(c.id))] } : next);
        if (!after) listRef.current?.scrollTo({ top: 0 });
      } catch (e) {
        if (mine !== asked.current) return;
        const code = (e as { code?: TransportErrorCode } | null)?.code ?? 'INTERNAL';
        setError(code);
        if (code === 'UNAUTHORIZED') setAskKey(true);
      }
      setBusy(false);
    },
    [searchGifs],
  );

  // Asked for when the tab is first opened, and again when the typing rests
  const opened = useRef(false);
  useEffect(() => {
    if (!on) return;
    const wait = window.setTimeout(() => void load(query), opened.current ? REST_MS : 0);
    return () => clearTimeout(wait);
    // Coming back to the tab keeps what is there
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, on && !opened.current]);
  useEffect(() => {
    if (on) opened.current = true;
  }, [on]);
  useEffect(() => () => void asked.current++, []);

  const more = () => {
    const list = listRef.current;
    if (!list || busy || error || !page?.nextCursor) return;
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 300) void load(query, page);
  };

  const keyForm = askKey || (page?.needsKey && page.items.length === 0 && !query);
  return (
    <div className="flex h-full flex-col">
      <div className="relative mx-1 mb-1.5 shrink-0">
        <Search
          size={16}
          strokeWidth={1.75}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink2"
        />
        <input
          dir="auto"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search GIFs"
          placeholder="Search GIFs"
          autoComplete="off"
          spellCheck={false}
          className="focus-ring-in h-9 w-full rounded-[10px] bg-inset ps-9 pe-3 text-[14px] text-ink placeholder:text-ink3"
        />
        <Caret />
      </div>

      {keyForm ? (
        <div className="content-in p-2">
          <GifKey
            rejected={error === 'UNAUTHORIZED'}
            onSaved={() => {
              setAskKey(false);
              void load(query);
            }}
          />
          {page && page.items.length > 0 && error !== 'UNAUTHORIZED' && (
            <button
              type="button"
              onClick={() => setAskKey(false)}
              className="press focus-ring mt-2 h-8 rounded-lg px-2 text-[13px] font-semibold text-ink2 hover:bg-hover"
            >
              Back to the GIFs
            </button>
          )}
        </div>
      ) : (
        <>
          <div
            ref={listRef}
            onScroll={more}
            aria-busy={busy}
            className={cn('fade min-h-0 flex-1 overflow-y-auto overscroll-contain px-1', busy && page && 'opacity-60')}
          >
            {error && (
              <div role="alert" className="px-2 py-6 text-center text-[14px] text-ink2">
                <p>
                  {error === 'RATE_LIMITED'
                    ? 'Your GIPHY key has used up its searches for now. Try again later.'
                    : 'GIPHY can’t be reached right now.'}
                </p>
                <button
                  type="button"
                  onClick={() => void load(query, page?.nextCursor ? page : undefined)}
                  className="press focus-ring mt-2 h-8 rounded-lg px-3 text-[13px] font-semibold text-green-text hover:bg-hover"
                >
                  Try again
                </button>
              </div>
            )}
            {page?.items.length === 0 && !busy && !error && (
              <p dir="auto" className="pt-16 text-center text-[14px] text-ink2">
                No GIFs for “{query.trim()}”
              </p>
            )}
            <div className="flex gap-1.5">
              {columns(page?.items ?? []).map((list, i) => (
                <div key={i} className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {list.map((clip) => (
                    <GifChoice key={clip.id} clip={clip} on={on} onPick={() => onPick(clip)} />
                  ))}
                </div>
              ))}
            </div>
          </div>
          {page?.needsKey ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => setAskKey(true)}
              className="focus-ring-in mt-1 h-8 shrink-0 rounded-lg text-[13px] font-semibold text-green-text hover:bg-hover"
            >
              Search all GIFs with GIPHY
            </button>
          ) : (
            page && <p className="shrink-0 pt-1 text-center text-[11px] text-ink2">Powered by GIPHY</p>
          )}
        </>
      )}
    </div>
  );
}

/** Moves only while its tab is open and it can be seen. */
function GifChoice({ clip, on, onPick }: { clip: ClipChoice; on: boolean; onPick: () => void }) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!video || !on || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const watch = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) video.play()?.catch(() => {});
      else video.pause();
    });
    watch.observe(video);
    return () => {
      watch.disconnect();
      video.pause();
    };
  }, [on, video]);
  return (
    <button
      type="button"
      role="menuitem"
      aria-label={`Send GIF: ${clip.label}`}
      title={clip.label}
      onClick={onPick}
      className="press focus-ring-in content-in w-full shrink-0 overflow-hidden rounded-lg bg-inset"
      style={{ aspectRatio: `${clip.width} / ${clip.height}` }}
    >
      <video
        ref={setVideo}
        src={clip.previewUrl ?? clip.url}
        poster={clip.thumbUrl}
        muted
        loop
        playsInline
        preload="none"
        className="h-full w-full object-cover"
      />
    </button>
  );
}
