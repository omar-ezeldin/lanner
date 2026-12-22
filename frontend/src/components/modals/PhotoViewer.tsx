import { ChevronLeft, ChevronRight, Download, ExternalLink, Forward, ImageIcon, MessageCircle, Pencil, SmilePlus, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AnimatePresence, usePresence } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Reactions } from '@/components/chat/Bubble';
import { MessageMenu } from '@/components/chat/MessageMenu';
import { VideoPlayer } from '@/components/modals/VideoPlayer';
import { Menu, MenuItem, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { Swap } from '@/components/ui/Swap';
import { getBidiProps } from '@/lib/bidi';
import { copyPhoto, openFile, saveFile } from '@/lib/copy';
import { formatSidebarTime } from '@/lib/format';
import { canOpen } from '@/lib/openable';
import { playGlide, prefersReducedMotion } from '@/motion/springs';
import { photoToEdit, useLannerStore } from '@/store/useLannerStore';
import type { MediaItem, MessageRecord } from '@/transport';

const NOTHING: MediaItem[] = [];

/** Where the same photo is on the page now, if it is in view. */
function placeOf(mediaId: string): DOMRect | null {
  for (const el of document.querySelectorAll(`[data-photo-id="${CSS.escape(mediaId)}"]`)) {
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.bottom > 0 && box.top < window.innerHeight) return box;
  }
  return null;
}

/** What stands in the chat can be opened, also before the list of its files is there. */
function withShown(media: MediaItem[], messages: MessageRecord[] = []): MediaItem[] {
  const listed = new Set(media.map((m) => m.mediaId));
  const missing = messages.flatMap((m): MediaItem[] =>
    m.media && !m.deleted && (m.media.kind === 'image' || m.media.kind === 'video') && !listed.has(m.media.mediaId)
      ? [{ ...m.media, kind: m.media.kind, category: 'media', messageId: m.id, chatId: m.chatId, url: m.media.fullUrl, senderName: m.senderName, createdAt: m.createdAt }]
      : [],
  );
  return missing.length ? [...media, ...missing] : media;
}

export function PhotoViewer({ onJumpToMessage }: { onJumpToMessage: (messageId: string) => void }) {
  const id = useLannerStore((s) => s.lightboxMediaId);
  const media = useLannerStore((s) =>
    s.activeChatId ? (s.mediaByChat[s.activeChatId] ?? NOTHING) : NOTHING,
  );
  const messages = useLannerStore((s) => (id && s.activeChatId ? s.messagesByChat[s.activeChatId] : undefined));
  // In the order of the chat: older to the left, newer to the right
  const photos = useMemo(
    () =>
      withShown(media, messages)
        .filter((m) => m.kind === 'image' || m.kind === 'video')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [media, messages],
  );
  const open = photos.some((p) => p.mediaId === id);
  return <AnimatePresence>{open && id && <Viewer key="viewer" id={id} photos={photos} onJumpToMessage={onJumpToMessage} />}</AnimatePresence>;
}

/** The small one until the photo is there, and in its place when it never comes. */
function Picture({
  photo,
  imgRef,
  className,
  ...rest
}: { photo: MediaItem; imgRef?: React.Ref<HTMLImageElement> } & React.ImgHTMLAttributes<HTMLImageElement>) {
  const [state, setState] = useState<'loading' | 'there' | 'gone'>('loading');
  const small = photo.thumbUrl && photo.thumbUrl !== photo.url ? photo.thumbUrl : undefined;
  return (
    <div className="relative flex h-full min-h-0 w-full items-center justify-center" onClick={(e) => e.target === e.currentTarget && useLannerStore.getState().setLightboxMediaId(null)}>
      {small && (
        <img
          src={small}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={(e) => (e.currentTarget.style.visibility = 'hidden')}
          className="fade pointer-events-none absolute inset-0 h-full w-full object-contain blur-[6px]"
          style={{ opacity: state === 'there' ? 0 : 0.75 }}
        />
      )}
      <img
        {...rest}
        ref={imgRef}
        src={photo.url ?? photo.thumbUrl ?? ''}
        onLoad={() => setState('there')}
        onError={() => setState('gone')}
        className={className}
        style={state === 'gone' ? { visibility: 'hidden', position: 'absolute' } : undefined}
      />
      {state !== 'there' && (
        <p role="status" className="content-in absolute flex items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-[14px]">
          {state === 'loading' ? 'Getting the photo' : 'This photo couldn’t be loaded'}
        </p>
      )}
    </div>
  );
}

/** The photo flies out of its message, and back into it. */
function Viewer({
  id,
  photos,
  onJumpToMessage,
}: {
  id: string;
  photos: MediaItem[];
  onJumpToMessage: (messageId: string) => void;
}) {
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);
  const setEditingPhoto = useLannerStore((s) => s.setEditingPhoto);
  const setForwarding = useLannerStore((s) => s.setForwarding);
  const [isPresent, safeToRemove] = usePresence();
  const backRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLElement>(null);
  const running = useRef<Animation[]>([]);
  const returnTo = useRef<Element | null>(null);
  const [zoomed, setZoomed] = useState(false);

  const index = photos.findIndex((p) => p.mediaId === id);
  const photo = photos[index]!;
  const url = photo.url ?? photo.thumbUrl ?? '';
  const message = useLannerStore((s) =>
    s.messagesByChat[photo.chatId]?.find((m) => m.id === photo.messageId && !m.deleted),
  );
  const [reactAt, setReactAt] = useState<MenuPoint | null>(null);
  const closeReact = useCallback(() => setReactAt(null), []);
  const step = (by: number) => {
    const next = photos[index + by];
    if (next) {
      setZoomed(false);
      setReactAt(null);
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
      // Not loaded yet, or never: it has no size to fly with
      const from = prefersReducedMotion() || box.width < 8 || box.height < 8 ? null : placeOf(id);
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
    if (!isPresent || !(img instanceof HTMLImageElement) || img.complete) return play();
    // Closed before it came: only the way out counts then
    img.addEventListener('load', play, { once: true });
    img.addEventListener('error', play, { once: true });
    return () => {
      img.removeEventListener('load', play);
      img.removeEventListener('error', play);
    };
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
      // The open menu, and a bar that is held with the keys, come first
      const { editingPhoto, forwarding } = useLannerStore.getState();
      if (reactAt || menuAt || editingPhoto || forwarding) return;
      if (e.key === 'Escape' && document.fullscreenElement) void document.exitFullscreen();
      else if (e.key === 'Escape') setLightboxMediaId(null);
      else if ((e.target as HTMLElement).closest('[role="slider"]')) return;
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  const isVideo = photo.kind === 'video';
  const button =
    'press flex h-10 w-10 items-center justify-center rounded-full text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:bg-white/20';

  return (
    <div
      ref={backRef}
      role="dialog"
      data-viewer
      aria-modal="true"
      aria-label={isVideo ? 'Video' : 'Photo'}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#080b0a] text-white outline-none"
      style={{ pointerEvents: isPresent ? undefined : 'none', '--c-bg': '#080b0a' } as React.CSSProperties}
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
        {!isVideo && (
          <button type="button" aria-label="Edit and send" title="Edit and send" onClick={() => setEditingPhoto(photoToEdit(photo))} className={button}>
            <Pencil size={19} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        {message && (
          <button type="button" aria-label="Forward" title="Forward" onClick={() => setForwarding([message])} className={button}>
            <Forward size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        <a href={url} download={photo.fileName ?? (isVideo ? 'video' : 'photo')} onClick={(e) => { e.preventDefault(); saveFile(url, photo.fileName ?? (isVideo ? 'video' : 'photo')); }} aria-label={isVideo ? 'Save video' : 'Save photo'} title={isVideo ? 'Save video' : 'Save photo'} className={button}>
          <Download size={20} strokeWidth={1.75} aria-hidden="true" />
        </a>
        <button type="button" aria-label={isVideo ? 'Close video' : 'Close photo'} title="Close (Esc)" onClick={() => setLightboxMediaId(null)} className={button}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </header>
      {/* The photos lie side by side and the row moves, so a fast second press goes on from where it is */}
      <Menu at={menuAt} label="Options" onClose={closeMenu}>
        {!isVideo && (
          <>
            <MenuItem icon={ImageIcon} onSelect={() => { closeMenu(); copyPhoto(url); }}>
              Copy photo
            </MenuItem>
            <MenuItem icon={Pencil} onSelect={() => { closeMenu(); setEditingPhoto(photoToEdit(photo)); }}>
              Draw and send
            </MenuItem>
          </>
        )}
        {message && (
          <MenuItem icon={Forward} onSelect={() => { closeMenu(); setForwarding([message]); }}>
            Forward
          </MenuItem>
        )}
        {useLannerStore.getState().opensFiles && canOpen(photo.fileName, isVideo ? 'video/mp4' : 'image/jpeg') && (
          <MenuItem icon={ExternalLink} onSelect={() => { closeMenu(); openFile(url, photo.fileName ?? ''); }}>
            Open in another program
          </MenuItem>
        )}
        <MenuItem icon={Download} onSelect={() => { closeMenu(); saveFile(url, photo.fileName ?? (isVideo ? 'video' : 'photo')); }}>
          Save
        </MenuItem>
        <MenuItem
          icon={MessageCircle}
          onSelect={() => {
            closeMenu();
            setLightboxMediaId(null);
            onJumpToMessage(photo.messageId);
          }}
        >
          Go to the message
        </MenuItem>
      </Menu>
      <div
        className="relative min-h-0 flex-1"
        onContextMenu={(e) => {
          if (!(e.target as HTMLElement).closest('img, video')) return;
          e.preventDefault();
          setMenuAt({ x: e.clientX, y: e.clientY });
        }}
      >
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
                    <div
                      className="grid h-full w-full place-items-center [container-type:size]"
                      onClick={(e) => e.target === e.currentTarget && setLightboxMediaId(null)}
                    >
                      <VideoPlayer video={p} on={here && isPresent} frameRef={here ? (imgRef as React.Ref<HTMLDivElement>) : undefined} />
                    </div>
                  ) : (
                    <Picture
                      photo={p}
                      imgRef={here ? (imgRef as React.Ref<HTMLImageElement>) : undefined}
                      data-viewing={here ? p.mediaId : undefined}
                      alt={here ? (p.caption ?? 'Photo') : ''}
                      draggable={false}
                      onClick={() => setZoomed((z) => !z)}
                      className={`max-h-full max-w-full rounded-lg object-contain transition-[scale] duration-200 ease-(--ease) ${
                        here && zoomed ? 'scale-[2] cursor-zoom-out' : 'cursor-zoom-in'
                      }`}
                    />
                  )}
                </div>
                <figcaption className="flex flex-col items-center px-6 pb-4 text-[15px]">
                  {p.caption && (
                    <p {...getBidiProps(p.caption)} className="pb-2 text-center">
                      {p.caption}
                    </p>
                  )}
                  <div className="flex h-9 items-center gap-1">
                    {here && message && (
                      <>
                        <div className="[&>div]:mt-0 [&>div]:pb-0">
                          <Reactions message={message} hidden={false} />
                        </div>
                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={reactAt !== null}
                          onClick={(e) => {
                            const box = e.currentTarget.getBoundingClientRect();
                            setReactAt({ ...pointBelow(e.currentTarget, e.detail === 0), y: box.top - 4 });
                          }}
                          className="press flex h-9 items-center gap-2 rounded-full px-3 text-[14px] font-semibold text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
                        >
                          <SmilePlus size={18} strokeWidth={1.75} aria-hidden="true" />
                          React
                        </button>
                      </>
                    )}
                  </div>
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
      {message && <MessageMenu message={message} at={reactAt} reactOnly onClose={closeReact} />}
    </div>
  );
}
