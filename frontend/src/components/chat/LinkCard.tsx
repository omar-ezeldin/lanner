import { Play } from 'lucide-react';
import { useState } from 'react';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import type { LinkPreview } from '@/transport';
import { followLink } from './text';

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Over the words when it lies flat; an upright or small one stands beside them. */
export const hasWidePicture = (link: LinkPreview) =>
  Boolean(link.thumbUrl || link.fullUrl) && (link.width ?? 0) >= 280 && (link.width ?? 0) / (link.height || 1) >= 1.25;

/** The larger one lies over the small one once it is there. */
export function LinkPicture({ link, mark }: { link: LinkPreview; mark: number }) {
  const [there, setThere] = useState(false);
  return (
    <>
      {link.thumbUrl && <img src={link.thumbUrl} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />}
      {link.fullUrl && (
        <img
          src={link.fullUrl}
          alt=""
          draggable={false}
          decoding="async"
          onLoad={() => setThere(true)}
          className="fade absolute inset-0 h-full w-full object-cover"
          style={{ opacity: there ? 1 : 0 }}
        />
      )}
      {link.video && (
        <span aria-hidden="true" className="absolute inset-0 m-auto flex items-center justify-center rounded-full bg-black/60 text-white" style={{ width: mark, height: mark }}>
          <Play size={mark * 0.45} fill="currentColor" strokeWidth={0} className="translate-x-[6%]" />
        </span>
      )}
    </>
  );
}

/** What a link is about, over the message that has it. All of it is the link. */
export function LinkCard({ link }: { link: LinkPreview }) {
  const wide = hasWidePicture(link);
  const picture = Boolean(link.thumbUrl || link.fullUrl);
  const title = getBidiProps(link.title ?? '');
  const more = getBidiProps(link.description ?? '');
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noreferrer noopener"
      draggable={false}
      data-link=""
      onClick={(e) => followLink(e, link.url)}
      onDoubleClick={(e) => e.stopPropagation()}
      aria-label={`${link.video ? 'Video' : 'Link'}: ${link.title || hostOf(link.url)}, ${hostOf(link.url)}`}
      className={cn('focus-ring-in relative mb-1 flex overflow-hidden rounded-lg bg-inset after:pointer-events-none after:absolute after:inset-0 after:bg-ink/5 after:opacity-0 after:transition-opacity hover:after:opacity-100', wide ? 'flex-col' : 'min-h-[76px]')}
    >
      {picture && (
        <span
          className={cn('relative block shrink-0 overflow-hidden bg-inset', !wide && 'w-[84px]')}
          style={wide ? { aspectRatio: `${link.width} / ${link.height}`, maxHeight: 220 } : undefined}
        >
          <LinkPicture link={link} mark={wide ? 48 : 32} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col justify-center px-2.5 py-2">
        {link.title && (
          <span dir={title.dir} lang={title.lang} className="line-clamp-2 text-[14px] leading-[19px] font-semibold break-words text-ink">
            {link.title}
          </span>
        )}
        {link.description && (
          <span dir={more.dir} lang={more.lang} className={cn('mt-0.5 text-[13px] leading-[18px] break-words text-(--meta)', wide ? 'line-clamp-2' : 'line-clamp-1')}>
            {link.description}
          </span>
        )}
        <span dir="ltr" className="mt-0.5 truncate text-left text-[12px] leading-4 text-(--meta)">
          {hostOf(link.url)}
        </span>
      </span>
    </a>
  );
}
