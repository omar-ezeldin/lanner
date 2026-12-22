import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AnimatePresence, usePresence } from 'motion/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Swap } from '@/components/ui/Swap';
import { getBidiProps } from '@/lib/bidi';
import { formatSidebarTime } from '@/lib/format';
import { playGlide, prefersReducedMotion } from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';
import type { MediaItem } from '@/transport';

const NOTHING: MediaItem[] = [];

/** Where the same photo is on the page now, if it is in view. */
function placeOf(mediaId: string): DOMRect | null {
  for (const el of document.querySelectorAll(`[data-photo-id="${CSS.escape(mediaId)}"]`)) {
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.bottom > 0 && box.top < window.innerHeight) return box;
  }
  return null;
}

export function PhotoViewer() {
  const id = useLannerStore((s) => s.lightboxMediaId);
  const media = useLannerStore((s) =>
    s.activeChatId ? (s.mediaByChat[s.activeChatId] ?? NOTHING) : NOTHING,
  );
  // In the order of the chat: older to the left, newer to the right
  const photos = useMemo(
    () =>
      media
        .filter((m) => m.kind === 'image' || m.kind === 'video')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [media],
  );
  const open = photos.some((p) => p.mediaId === id);
  return <AnimatePresence>{open && id && <Viewer key="viewer" id={id} photos={photos} />}</AnimatePresence>;
}

/** The photo flies out of its message, and back into it. */
function Viewer({ id, photos }: { id: string; photos: MediaItem[] }) {
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);
  const [isPresent, safeToRemove] = usePresence();
  const backRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement & HTMLVideoElement>(null);
  const running = useRef<Animation[]>([]);
  const returnTo = useRef<Element | null>(null);
  const [zoomed, setZoomed] = useState(false);

  const index = photos.findIndex((p) => p.mediaId === id);
  const photo = photos[index]!;
  const url = photo.url ?? photo.thumbUrl ?? '';
  const step = (by: number) => {
    const next = photos[index + by];
    if (next) {
      setZoomed(false);
      setLightboxMediaId(next.mediaId);
    }
  };

  useLayoutEffect(() => {
    const back = backRef.current;
    const img = imgRef.current;
    if (!back || !img || typeof img.animate !== 'function') {
      if (!isPresent) queueMicrotask(safeToRemove);
      return;
    }
    const { slowMo } = useLannerStore.getState();
    const play = () => {
      // Turned round halfway: go on from where it is
      const midway = running.current.some((a) => a.playState === 'running');
      const now = { transform: getComputedStyle(img).transform, opacity: getComputedStyle(back).opacity };
      for (const a of running.current) a.cancel();
      const box = img.getBoundingClientRect();
      const from = prefersReducedMotion() ? null : placeOf(id);
      const away = from
        ? `translate(${from.left + from.width / 2 - box.left - box.width / 2}px, ${
            from.top + from.height / 2 - box.top - box.height / 2
          }px) scale(${Math.max(from.width / box.width, from.height / box.height)})`
        : 'scale(0.94)';
      const start = midway ? now.transform : isPresent ? away : 'none';
      const fade = midway ? now.opacity : isPresent ? '0' : '1';
      running.current = [
        playGlide(img, [{ transform: start }, { transform: isPresent ? 'none' : away }], slowMo),
        playGlide(back, [{ opacity: fade }, { opacity: isPresent ? 1 : 0 }], slowMo),
      ];
      running.current[1]!.onfinish = () => {
        if (isPresent) return;
        back.style.visibility = 'hidden';
        safeToRemove();
      };
    };
    // A video has its size at once
    if (img.tagName === 'VIDEO' || img.complete) play();
    else img.addEventListener('load', play, { once: true });
    // Going to the next photo moves the row instead
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPresent]);

  useEffect(() => {
    returnTo.current = document.activeElement;
    backRef.current?.focus({ preventScroll: true });
    return () => {
      if (returnTo.current instanceof HTMLElement) returnTo.current.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (!isPresent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxMediaId(null);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  // Only the one in front plays, and not over a voice message
  useEffect(() => {
    const video = imgRef.current;
    if (!isPresent || video?.tagName !== 'VIDEO') return;
    useLannerStore.getState().pauseVoiceNote();
    video.play().catch(() => {});
    return () => video.pause();
  }, [id, isPresent]);

  const isVideo = photo.kind === 'video';
  const button =
    'press flex h-10 w-10 items-center justify-center rounded-full text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:bg-white/20';

  return (
    <div
      ref={backRef}
      role="dialog"
      aria-modal="true"
      aria-label={isVideo ? 'Video' : 'Photo'}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#080b0a] text-white outline-none"
      style={{ pointerEvents: isPresent ? undefined : 'none' }}
    >
      <header className="flex h-[60px] shrink-0 items-center gap-1 px-3">
        <p className="min-w-0 flex-1 truncate ps-2 text-[14px]">
          <bdi className="font-semibold">{photo.senderName}</bdi>
          <span className="ms-2 text-white/70 tabular-nums">{formatSidebarTime(photo.createdAt)}</span>
        </p>
        {photos.length > 1 && (
          <span className="px-2 text-[14px] text-white/70 tabular-nums">
            {index + 1} of {photos.length}
          </span>
        )}
        {!isVideo && (
          <button
            type="button"
            aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
            aria-pressed={zoomed}
            onClick={() => setZoomed((z) => !z)}
            className={button}
          >
            <Swap id={zoomed ? 'out' : 'in'}>
              {zoomed ? (
                <ZoomOut size={20} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <ZoomIn size={20} strokeWidth={1.75} aria-hidden="true" />
              )}
            </Swap>
          </button>
        )}
        <a href={url} download={photo.fileName ?? (isVideo ? 'video' : 'photo')} aria-label={isVideo ? 'Save video' : 'Save photo'} title={isVideo ? 'Save video' : 'Save photo'} className={button}>
          <Download size={20} strokeWidth={1.75} aria-hidden="true" />
        </a>
        <button type="button" aria-label={isVideo ? 'Close video' : 'Close photo'} title="Close (Esc)" onClick={() => setLightboxMediaId(null)} className={button}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </header>
      {/* The photos lie side by side and the row moves, so a fast second press goes on from where it is */}
      <div className="relative min-h-0 flex-1">
        <div className="photo-row absolute inset-0" style={{ transform: `translateX(calc(${-index} * (100% + 32px)))` }}>
          {photos.map((p, i) => {
            if (Math.abs(i - index) > 2) return null;
            const here = i === index;
            return (
              <figure
                key={p.mediaId}
                aria-hidden={!here}
                className="absolute inset-0 flex flex-col"
                style={{ transform: `translateX(calc(${i} * (100% + 32px)))` }}
              >
                <div
                  className="flex min-h-0 flex-1 items-center justify-center px-16 pb-4 max-[760px]:px-2"
                  onClick={(e) => e.target === e.currentTarget && setLightboxMediaId(null)}
                >
                  {p.kind === 'video' ? (
                    <video
                      ref={here ? imgRef : undefined}
                      src={p.url}
                      poster={p.thumbUrl}
                      width={p.width}
                      height={p.height}
                      controls={here && !p.gif}
                      loop={p.gif}
                      muted={p.gif}
                      playsInline
                      preload="none"
                      aria-label={p.caption ?? 'Video'}
                      className="h-auto max-h-full w-[min(100%,1100px)] rounded-lg object-contain"
                    />
                  ) : (
                    <img
                      ref={here ? imgRef : undefined}
                      src={p.url ?? p.thumbUrl ?? ''}
                      alt={here ? (p.caption ?? 'Photo') : ''}
                      draggable={false}
                      onClick={() => setZoomed((z) => !z)}
                      className={`max-h-full max-w-full rounded-lg object-contain transition-[scale] duration-200 ease-(--ease) ${
                        here && zoomed ? 'scale-[2] cursor-zoom-out' : 'cursor-zoom-in'
                      }`}
                    />
                  )}
                </div>
                <figcaption {...getBidiProps(p.caption ?? '')} className="min-h-12 px-6 pb-5 text-center text-[15px]">
                  {p.caption}
                </figcaption>
              </figure>
            );
          })}
        </div>
      </div>
      {index > 0 && (
        <button type="button" aria-label="The one before" onClick={() => step(-1)} className={`${button} absolute top-1/2 left-3`}>
          <ChevronLeft size={24} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
      {index < photos.length - 1 && (
        <button type="button" aria-label="The next one" onClick={() => step(1)} className={`${button} absolute top-1/2 right-3`}>
          <ChevronRight size={24} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
