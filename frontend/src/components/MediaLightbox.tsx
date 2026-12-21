import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { formatSidebarTime } from '@/lib/format';
import {
  EXIT,
  SPRING_GENTLE,
  scaleTransitionForSlowMo,
} from '@/motion/springs';
import { useLannerStore } from '@/store/useLannerStore';
import type { MediaItem } from '@/transport';

const EMPTY_MEDIA: MediaItem[] = [];

function deriveFileName(item: MediaItem): string {
  if (item.fileName && item.fileName.trim()) {
    return item.fileName.trim();
  }
  const ext = item.mimeType?.split('/')[1]?.split('+')[0] || 'png';
  return `${item.mediaId}.${ext}`;
}

export function MediaLightbox() {
  const lightboxMediaId = useLannerStore((s) => s.lightboxMediaId);
  const mediaItems = useLannerStore((s) =>
    s.activeChatId ? (s.mediaByChat[s.activeChatId] ?? EMPTY_MEDIA) : EMPTY_MEDIA,
  );
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);
  const slowMo = useLannerStore((s) => s.slowMo);

  const [zoomed, setZoomed] = useState(false);

  const imageItems = useMemo(
    () =>
      mediaItems.filter(
        (item) => item.category === 'media' && item.kind === 'image',
      ),
    [mediaItems],
  );

  const currentIndex = useMemo(() => {
    if (!lightboxMediaId) return -1;
    return imageItems.findIndex((item) => item.mediaId === lightboxMediaId);
  }, [imageItems, lightboxMediaId]);

  const currentItem = currentIndex >= 0 ? imageItems[currentIndex] : null;
  const isOpen = Boolean(lightboxMediaId && currentItem);

  const leave = scaleTransitionForSlowMo(EXIT, slowMo);
  const gentle = scaleTransitionForSlowMo(SPRING_GENTLE, slowMo);

  // Reset zoom whenever navigating between images or closing
  useEffect(() => {
    setZoomed(false);
  }, [lightboxMediaId]);

  const close = useCallback(() => {
    setLightboxMediaId(null);
  }, [setLightboxMediaId]);

  const goPrev = useCallback(() => {
    if (imageItems.length <= 1 || currentIndex < 0) return;
    const prevIdx = (currentIndex - 1 + imageItems.length) % imageItems.length;
    setLightboxMediaId(imageItems[prevIdx]!.mediaId);
  }, [currentIndex, imageItems, setLightboxMediaId]);

  const goNext = useCallback(() => {
    if (imageItems.length <= 1 || currentIndex < 0) return;
    const nextIdx = (currentIndex + 1) % imageItems.length;
    setLightboxMediaId(imageItems[nextIdx]!.mediaId);
  }, [currentIndex, imageItems, setLightboxMediaId]);

  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'ArrowLeft') {
        if (imageItems.length > 1) {
          e.preventDefault();
          e.stopPropagation();
          goPrev();
        }
      } else if (e.key === 'ArrowRight') {
        if (imageItems.length > 1) {
          e.preventDefault();
          e.stopPropagation();
          goNext();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close, goNext, goPrev, imageItems.length, isOpen]);

  const senderLabel = currentItem?.senderName || 'Shared media';
  const senderBidi = getBidiProps(senderLabel);
  const caption = currentItem?.caption ?? '';
  const captionBidi = getBidiProps(caption);
  const mediaUrl = currentItem?.url ?? currentItem?.thumbUrl ?? '';
  const fileName = currentItem ? deriveFileName(currentItem) : 'image.png';

  return (
    <AnimatePresence>
      {isOpen && currentItem && (
        <motion.div
          key="media-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: leave }}
          transition={gentle}
          onClick={close}
          className="fixed inset-0 z-50 flex flex-col items-center justify-between overscroll-contain bg-[#0B0B0A]/[0.97] p-5 sm:p-6"
        >
          {/* Top toolbar — stays dark-consistent in both Obsidian & Alabaster */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex w-full max-w-5xl items-center justify-between gap-4 text-[#F5F3EE]"
          >
            <div className="min-w-0 text-start">
              <p
                className={cn(
                  'truncate text-[14px] font-semibold',
                  senderBidi.dir === 'rtl' ? 'leading-[1.45]' : 'leading-[1.3]',
                )}
              >
                <bdi dir={senderBidi.dir} lang={senderBidi.lang}>
                  {senderLabel}
                </bdi>
              </p>
              <div className="mt-0.5 flex items-center gap-2 text-[12px] text-[#C8C4BC] tabular-nums">
                <span dir="ltr">{formatSidebarTime(currentItem.createdAt)}</span>
                {imageItems.length > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr">
                      {currentIndex + 1} / {imageItems.length}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
                aria-pressed={zoomed}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#21211E] text-[#F5F3EE] transition-colors hover:bg-[#2C2C28] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34D399]"
              >
                {zoomed ? (
                  <ZoomOut size={16} strokeWidth={1.65} aria-hidden="true" />
                ) : (
                  <ZoomIn size={16} strokeWidth={1.65} aria-hidden="true" />
                )}
              </button>

              {mediaUrl && (
                <a
                  href={mediaUrl}
                  download={fileName}
                  aria-label="Download image"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#21211E] text-[#F5F3EE] transition-colors hover:bg-[#2C2C28] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34D399]"
                >
                  <Download size={16} strokeWidth={1.65} aria-hidden="true" />
                </a>
              )}

              <button
                type="button"
                onClick={close}
                aria-label="Close image preview"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#21211E] text-[#F5F3EE] transition-colors hover:bg-[#2C2C28] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34D399]"
              >
                <X size={17} strokeWidth={1.65} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Main image stage */}
          <div className="relative my-4 flex w-full max-w-5xl flex-1 items-center justify-center overflow-hidden">
            {imageItems.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goPrev();
                }}
                aria-label="Previous image"
                className="absolute start-1 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[#21211E] text-[#F5F3EE] transition-colors hover:bg-[#2C2C28] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34D399] sm:start-2"
              >
                <ChevronLeft size={19} strokeWidth={1.65} aria-hidden="true" />
              </button>
            )}

            <motion.div
              key={currentItem.mediaId}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96, transition: leave }}
              transition={gentle}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-full max-w-full items-center justify-center"
            >
              <motion.img
                src={mediaUrl}
                alt={caption || senderLabel}
                animate={{ scale: zoomed ? 2 : 1 }}
                transition={gentle}
                onClick={() => setZoomed((z) => !z)}
                style={{ transformOrigin: 'center center' }}
                className={cn(
                  'max-h-[72vh] max-w-[min(86vw,960px)] select-none rounded-xl object-contain will-change-transform',
                  zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in',
                )}
              />
            </motion.div>

            {imageItems.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goNext();
                }}
                aria-label="Next image"
                className="absolute end-1 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[#21211E] text-[#F5F3EE] transition-colors hover:bg-[#2C2C28] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34D399] sm:end-2"
              >
                <ChevronRight size={19} strokeWidth={1.65} aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Caption footer */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex min-h-[24px] w-full max-w-[64ch] items-center justify-center"
          >
            {caption ? (
              <p
                className={cn(
                  'text-center text-[13px] text-[#F5F3EE]',
                  captionBidi.dir === 'rtl' ? 'leading-[1.55]' : 'leading-[1.45]',
                )}
              >
                <bdi dir={captionBidi.dir} lang={captionBidi.lang}>
                  {caption}
                </bdi>
              </p>
            ) : (
              <span className="text-[12px] text-[#C8C4BC]">
                Click image to toggle {zoomed ? '1×' : '2×'} zoom
              </span>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
