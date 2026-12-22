import { Plus } from 'lucide-react';
import { useEffect } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { IconButton } from '@/components/ui/IconButton';
import { formatDateSeparator, formatMessageTime } from '@/lib/format';
import { useLannerStore } from '@/store/useLannerStore';
import type { StatusPerson } from '@/transport';

export const statusTime = (iso: string) => `${formatDateSeparator(iso)}, ${formatMessageTime(iso)}`;
export const hasNews = (p: StatusPerson) => p.id !== 'me' && p.posts.some((post) => !post.seen);

/** One arc for every post; the ones that weren't watched yet are green. */
function Ring({ person, size }: { person: StatusPerson; size: number }) {
  const n = person.posts.length;
  const r = size / 2 + 3;
  const round = 2 * Math.PI * r;
  const gap = n > 1 ? Math.min(5, round / n / 3) : 0;
  const box = 2 * (r + 1.25);
  return (
    <svg aria-hidden="true" width={box} height={box} className="absolute" style={{ left: -4.25, top: -4.25 }}>
      <g transform={`rotate(-90 ${box / 2} ${box / 2})`} fill="none" strokeWidth={2} strokeLinecap={n > 1 ? 'butt' : undefined}>
        {person.posts.map((post, i) => (
          <circle
            key={post.id}
            cx={box / 2}
            cy={box / 2}
            r={r}
            className="fade"
            stroke={post.seen || person.id === 'me' ? 'var(--c-ink3)' : 'var(--c-green)'}
            strokeOpacity={post.seen || person.id === 'me' ? 0.55 : 1}
            strokeDasharray={`${round / n - gap} ${round}`}
            strokeDashoffset={(-i * round) / n - gap / 2}
          />
        ))}
      </g>
    </svg>
  );
}

function Row({ person, name }: { person: StatusPerson; name?: string }) {
  const last = person.posts.at(-1)!;
  const fresh = hasNews(person);
  return (
    <button
      type="button"
      data-status-of={person.id}
      onClick={() => useLannerStore.getState().setWatching({ personId: person.id })}
      aria-label={`${name ?? person.name}, ${person.posts.length === 1 ? '1 post' : `${person.posts.length} posts`}${fresh ? ', new' : ''}`}
      className="focus-ring-in flex h-[72px] w-full items-center gap-4 rounded-xl px-3.5 text-start hover:bg-hover"
    >
      <span className="relative flex">
        <Avatar name={person.name} seed={person.id} url={person.avatarUrl} size={44} />
        <Ring person={person} size={44} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex">
          <bdi className="truncate text-[15px] font-semibold text-ink">{name ?? person.name}</bdi>
        </span>
        <span className="block truncate text-[14px] text-ink2 tabular-nums">{statusTime(last.createdAt)}</span>
      </span>
    </button>
  );
}

/** What people posted in the last 24 hours, each of them once. */
export function StatusPage() {
  const statuses = useLannerStore((s) => s.statuses);
  const refresh = useLannerStore((s) => s.refreshStatuses);
  const post = useLannerStore((s) => s.setPostingStatus);
  useEffect(() => {
    void refresh().catch(() => {});
    // They end by themselves, also while the page stands open
    const timer = window.setInterval(() => void refresh().catch(() => {}), 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const mine = statuses.find((p) => p.id === 'me');
  const others = statuses.filter((p) => p.id !== 'me');
  const parts = [
    { title: 'New', people: others.filter(hasNews) },
    { title: 'Watched', people: others.filter((p) => !hasNews(p)) },
  ];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
      <div className="flex items-center gap-1 pe-2">
        <div className="min-w-0 flex-1">
          {mine ? (
            <Row person={mine} name="My status" />
          ) : (
            <button
              type="button"
              onClick={() => post(true)}
              className="focus-ring-in flex h-[72px] w-full items-center gap-4 rounded-xl px-3.5 text-start hover:bg-hover"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-raised text-green-text">
                <Plus size={22} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold text-ink">My status</span>
                <span className="block truncate text-[14px] text-ink2">Post something for 24 hours</span>
              </span>
            </button>
          )}
        </div>
        {mine && (
          <IconButton label="New status" onClick={() => post(true)}>
            <Plus size={21} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {parts.map(
        ({ title, people }) =>
          people.length > 0 && (
            <section key={title} aria-label={title}>
              <h3 className="px-3.5 pt-4 pb-1 text-[12px] font-semibold text-green-text">{title}</h3>
              {people.map((p) => (
                <Row key={p.id} person={p} />
              ))}
            </section>
          ),
      )}
      {others.length === 0 && (
        <p className="px-6 pt-10 text-center text-[14px] text-ink2">Nobody you know posted anything in the last 24 hours</p>
      )}
    </div>
  );
}
