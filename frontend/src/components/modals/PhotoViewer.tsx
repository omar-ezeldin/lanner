import { ChevronLeft, ChevronRight, Download, ExternalLink, Forward, ImageIcon, MessageCircle, Pencil, SmilePlus, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AnimatePresence, usePresence } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Reactions } from '@/components/chat/Bubble';
import { MessageMenu } from '@/components/chat/MessageMenu';
import { renderText } from '@/components/chat/text';
import { VideoPlayer, Waiting } from '@/components/modals/VideoPlayer';
import { Menu, MenuItem, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { Swap } from '@/components/ui/Swap';
import { getBidiProps } from '@/lib/bidi';
import { clickBeside } from '@/lib/clickBeside';
import { cn } from '@/lib/cn';
import { copyPhoto, openFile, saveFile } from '@/lib/copy';
import { formatSidebarTime } from '@/lib/format';
import { canOpen } from '@/lib/openable';
import { WHOLE, within, zoomAt, type Places, type Zoom } from '@/lib/zoom';
import { DRAG_FROM_PX, playGlide, prefersReducedMotion } from '@/motion/springs';
import { photoToEdit, useLannerStore } from '@/store/useLannerStore';
import type { MediaItem, MessageRecord } from '@/transport';

const NOTHING: MediaItem[] = [];
const LOOK: Record<string, [number, number]> = { ArrowLeft: [120, 0], ArrowRight: [-120, 0], ArrowUp: [0, 120], ArrowDown: [0, -120] };

/** `none`, or nothing at all, moves nothing. */
const partsOf = (style?: string): string[] => (!style || style === 'none' ? [] : style.split(' '));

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
    <div className="relative flex h-full min-h-0 w-full items-center justify-center">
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
      {state === 'loading' && (
        // Only a wait that lasts is shown
        <span className="content-in absolute" style={{ animationDelay: 'calc(400ms * var(--slow, 1))' }}>
          <Waiting messageId={photo.messageId} what="photo" />
        </span>
      )}
      {state === 'gone' && (
        <p role="status" className="content-in absolute rounded-full bg-black/70 px-4 py-2 text-[14px]">
          This photo couldn’t be loaded
        </p>
      )}
    </div>
  );
}

/** A line of space for the caption's edges to fade in, when there is more of it that way. */
const EDGE = '28px';

/**
 * What was written with it, as in the chat. One line sits quietly in the middle, a longer one reads as
 * text; past a few lines it scrolls, with its edges fading where there is more, and the photo keeps its room.
 */
function Caption({ text, here, onPointerDown }: { text: string; here: boolean; onPointerDown: () => void }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [more, setMore] = useState<{ up: boolean; down: boolean } | null>(null);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next =
      el.scrollHeight > el.clientHeight + 1
        ? { up: el.scrollTop > 1, down: el.scrollTop + el.clientHeight < el.scrollHeight - 1 }
        : null;
    setMore((was) => (was?.up === next?.up && was?.down === next?.down ? was : next));
  }, []);
  useLayoutEffect(() => {
    measure();
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [measure, text]);
  return (
    <p
      ref={ref}
      {...getBidiProps(text)}
      data-caption
      // The viewer is dark in both themes: links, code, selection and the scrollbar take the dark colours
      data-theme="obsidian"
      role={more ? 'region' : undefined}
      aria-label={more ? 'Caption' : undefined}
      tabIndex={here && more ? 0 : undefined}
      onScroll={measure}
      onPointerDown={onPointerDown}
      // A link to a group or a channel opens in Lanner, which lies behind the photo
      onClick={(e) => e.defaultPrevented && useLannerStore.getState().setLightboxMediaId(null)}
      className="mb-2 max-h-[min(25vh,239px)] w-fit max-w-[min(100%,38rem)] overflow-y-auto overscroll-contain rounded-md px-2 py-1 text-start leading-[22px] break-words whitespace-pre-wrap outline-none select-text [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/60 focus-visible:outline-solid"
      style={
        {
          '--c-inset': 'rgb(255 255 255 / 0.14)',
          maskImage: more
            ? `linear-gradient(transparent, #000 ${more.up ? EDGE : '0px'}, #000 calc(100% - ${more.down ? EDGE : '0px'}), transparent)`
            : undefined,
        } as React.CSSProperties
      }
    >
      {renderText(text)}
    </p>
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
  /** Closer than whole. How close is only on the photo itself: it changes in every frame. */
  const [zoomed, setZoomed] = useState(false);
  const zoom = useRef<Zoom>(WHOLE);
  const zooming = useRef<Animation | null>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);

  const index = photos.findIndex((p) => p.mediaId === id);
  const photo = photos[index]!;
  const url = photo.url ?? photo.thumbUrl ?? '';
  const message = useLannerStore((s) =>
    s.messagesByChat[photo.chatId]?.find((m) => m.id === photo.messageId && !m.deleted),
  );
  const [reactAt, setReactAt] = useState<MenuPoint | null>(null);
  const closeReact = useCallback(() => setReactAt(null), []);
  const placesNow = (): Places | null => {
    const img = imgRef.current;
    const room = roomRef.current?.getBoundingClientRect();
    if (!img || !room) return null;
    const box = img.getBoundingClientRect();
    // Where it would be whole: its size without the zoom, around the same middle
    const now = getComputedStyle(img);
    const [dx = 0, dy = 0] = partsOf(now.translate).map(parseFloat);
    const by = parseFloat(partsOf(now.scale)[0] ?? '1');
    const [width, height] = [box.width / by, box.height / by];
    return {
      photo: { left: box.left + box.width / 2 - dx - width / 2, top: box.top + box.height / 2 - dy - height / 2, width, height },
      room,
    };
  };
  /** The wheel and the hand are followed at once; a click and a key let it glide. */
  const setZoom = (to: Zoom, glides = false) => {
    const img = imgRef.current;
    if (!img || photos[index]?.kind === 'video') return;
    const now = getComputedStyle(img);
    const from = { translate: now.translate, scale: now.scale };
    zooming.current?.cancel();
    zooming.current = null;
    zoom.current = to;
    img.style.translate = to.by === 1 ? '' : `${to.x}px ${to.y}px`;
    img.style.scale = to.by === 1 ? '' : String(to.by);
    if (glides && !prefersReducedMotion() && typeof img.animate === 'function') {
      const end = { translate: `${to.x}px ${to.y}px`, scale: String(to.by) };
      zooming.current = playGlide(img, [from, end], useLannerStore.getState().slowMo);
    }
    setZoomed(to.by > 1);
  };
  const zoomTo = (by: number, at: { clientX: number; clientY: number } | null, glides: boolean) => {
    const places = placesNow();
    if (places) setZoom(zoomAt(zoom.current, by, at && { x: at.clientX, y: at.clientY }, places), glides);
  };
  const moveBy = (dx: number, dy: number, glides: boolean) => {
    const places = placesNow();
    const { by, x, y } = zoom.current;
    if (places) setZoom(within({ by, x: x + dx, y: y + dy }, places), glides);
  };
  /** A click goes there and back, a second one soon after always ends at the whole photo. */
  const click = (e: React.MouseEvent) => {
    if (dragged.current) return;
    if (zoom.current.by > 1 || e.detail > 1) setZoom(WHOLE, true);
    else zoomTo(2, e, true);
  };
  const drag = (e: React.PointerEvent<HTMLElement>) => {
    dragged.current = false;
    if (e.button !== 0 || zoom.current.by === 1) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let [x, y] = [e.clientX, e.clientY];
    const move = (ev: PointerEvent) => {
      // Let go where nobody saw it
      if (ev.buttons === 0) return end();
      if (!dragged.current && Math.hypot(ev.clientX - x, ev.clientY - y) < DRAG_FROM_PX) return;
      dragged.current = true;
      moveBy(ev.clientX - x, ev.clientY - y, false);
      [x, y] = [ev.clientX, ev.clientY];
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const onWheel = useRef<(e: WheelEvent) => void>(() => {});
  onWheel.current = (e) => {
    if (photo.kind === 'video' || !isPresent) return;
    // A caption that is longer than its room scrolls; Ctrl and the wheel still zoom
    const caption = (e.target as Element).closest?.('[data-caption]');
    if (caption && !e.ctrlKey && caption.scrollHeight > caption.clientHeight + 1) return;
    // Not passive: Ctrl and the wheel would make all of Lanner larger
    e.preventDefault();
    const px = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
    // Two fingers on a trackpad come as Ctrl and very small steps
    const by = e.ctrlKey ? Math.exp(-Math.max(-50, Math.min(50, px)) * 0.005) : Math.exp(-Math.max(-200, Math.min(200, px)) * 0.0015);
    zoomTo(zoom.current.by * by, e, false);
  };
  useEffect(() => {
    const room = roomRef.current;
    if (!room) return;
    const wheel = (e: WheelEvent) => onWheel.current(e);
    room.addEventListener('wheel', wheel, { passive: false });
    return () => room.removeEventListener('wheel', wheel);
  }, []);
  useEffect(() => {
    // Another size of the window: its edges stay outside or at the room's
    const fit = () => zoom.current.by > 1 && moveBy(0, 0, false);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });

  const step = (by: number) => {
    const next = photos[index + by];
    if (next) {
      setZoom(WHOLE, true);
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
      // Closed while it was close: it is whole again from here on, and flies from what was seen
      const { translate, scale } = getComputedStyle(img);
      const close = partsOf(translate).length > 0 || partsOf(scale).length > 0;
      zooming.current?.cancel();
      zooming.current = null;
      zoom.current = WHOLE;
      img.style.translate = '';
      img.style.scale = '';
      const [zx = '0px', zy = '0px'] = partsOf(translate);
      const seen = close ? `translate(${zx}, ${zy}) scale(${partsOf(scale)[0] ?? 1})` : 'none';
      const box = img.getBoundingClientRect();
      // Not loaded yet, or never: it has no size to fly with
      const from = prefersReducedMotion() || box.width < 8 || box.height < 8 ? null : placeOf(id);
      const away = from
        ? `translate(${from.left + from.width / 2 - box.left - box.width / 2}px, ${
            from.top + from.height / 2 - box.top - box.height / 2
          }px) scale(${Math.max(from.width / box.width, from.height / box.height)})`
        : 'scale(0.94)';
      const start = midway ? now.transform : isPresent ? away : seen;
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
      const { editingPhoto, forwarding, commandPaletteOpen } = useLannerStore.getState();
      if (reactAt || menuAt || editingPhoto || forwarding || commandPaletteOpen) return;
      if (e.key === 'Escape' && document.fullscreenElement) void document.exitFullscreen();
      else if (e.key === 'Escape') setLightboxMediaId(null);
      else if ((e.target as HTMLElement).closest('[role="slider"]')) return;
      else if (!isVideo && (e.key === '+' || e.key === '=')) zoomTo(zoom.current.by * 1.5, null, true);
      else if (!isVideo && e.key === '-') zoomTo(zoom.current.by / 1.5, null, true);
      else if (!isVideo && e.key === '0') setZoom(WHOLE, true);
      // Close, the arrows look around in the photo
      else if (zoom.current.by > 1 && e.key in LOOK) moveBy(LOOK[e.key]![0], LOOK[e.key]![1], true);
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
      className="fixed inset-0 z-50 flex flex-col overflow-hidden behind text-white outline-none"
      onClick={clickBeside(() => !dragged.current && setLightboxMediaId(null))}
      onPointerDownCapture={() => (dragged.current = false)}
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
            onClick={() => (zoomed ? setZoom(WHOLE, true) : zoomTo(2, null, true))}
            title={zoomed ? 'Zoom out' : 'Zoom in (wheel)'}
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
        ref={roomRef}
        // Close, the photo stays between the buttons; flying in and out it goes over them
        className={cn('relative min-h-0 flex-1', zoomed && isPresent && 'overflow-clip')}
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
                >
                  {p.kind === 'video' ? (
                    <div
                      className="grid h-full w-full place-items-center [container-type:size]"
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
                      onPointerDown={here ? drag : undefined}
                      onClick={click}
                      className={cn(
                        'max-h-full max-w-full object-contain',
                        here && zoomed ? 'cursor-grab touch-none active:cursor-grabbing' : 'cursor-zoom-in rounded-lg',
                      )}
                    />
                  )}
                </div>
                <figcaption
                  className={cn('fade relative flex flex-col items-center px-6 pb-4 text-[15px] max-[760px]:px-3', p.caption && 'pt-3', here && zoomed && 'pointer-events-none opacity-0')}
                  inert={!here || zoomed}
                >
                  {p.caption && (
                    // Darker under the words, so the chat behind doesn't shine through them. It fades out upwards behind the photo, never over it
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 -top-10 bottom-0 -z-10"
                      style={{ background: 'linear-gradient(to top, rgb(5 9 7 / 0.95) calc(100% - 64px), rgb(5 9 7 / 0.55) calc(100% - 32px), transparent)' }}
                    />
                  )}
                  {p.caption && <Caption text={p.caption} here={here} onPointerDown={() => (dragged.current = true)} />}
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
