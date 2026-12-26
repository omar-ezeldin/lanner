import { Download, ExternalLink, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';
import { clickBeside } from '@/lib/clickBeside';
import { openFile, saveFile } from '@/lib/copy';
import { fetchPdf } from '@/lib/pdf';
import { SPRING_FLUID } from '@/motion/springs';
import { comingWords, useLannerStore } from '@/store/useLannerStore';

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** As wide as a page is at 100%, if the window has the room. */
const PAGE = 860;
/** More pixels than this in one page only cost memory. */
const MOST_PIXELS = 12_000_000;

type State = 'loading' | 'locked' | 'broken' | 'gone' | PDFDocumentProxy;

const button =
  'press flex h-10 w-10 items-center justify-center rounded-full text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:bg-white/20 disabled:opacity-40';

/** A PDF, read inside Lanner. It is only opened by a click, and nothing in it can run or open an address. */
export function PdfViewer() {
  const file = useLannerStore((s) => s.reading);
  return <AnimatePresence>{file && <Viewer key={file.url} {...file} />}</AnimatePresence>;
}

function Viewer({ url, name }: { url: string; name: string }) {
  const close = () => useLannerStore.getState().setReading(null);
  const opens = useLannerStore((s) => s.opensFiles);
  const [state, setState] = useState<State>('loading');
  const far = useLannerStore((s) => comingWords(s, new URLSearchParams(url.split('?')[1]).get('messageId')));
  const [zoom, setZoom] = useState(1);
  const [at, setAt] = useState(1);
  const room = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(PAGE);
  const step = (by: 1 | -1) => setZoom((z) => ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + by))]!);

  useEffect(() => {
    let task: PDFDocumentLoadingTask | null = null;
    let here = true;
    void (async () => {
      try {
        task = await fetchPdf(url).catch(() => null);
        if (!here) return;
        if (!task) return setState('gone');
        const book = await task.promise;
        if (here) setState(book);
      } catch (err) {
        if (here) setState((err as Error).name === 'PasswordException' ? 'locked' : 'broken');
      }
    })();
    return () => {
      here = false;
      void task?.destroy();
    };
  }, [url]);

  useEffect(() => {
    const before = document.activeElement;
    const el = room.current!;
    el.focus({ preventScroll: true });
    const fit = () => setWidth(Math.min(PAGE, el.clientWidth - 48));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    // The browser would zoom the whole window
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (Math.abs(e.deltaY) > 2) step(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      watch.disconnect();
      el.removeEventListener('wheel', onWheel);
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) step(1);
      else if ((e.ctrlKey || e.metaKey) && e.key === '-') step(-1);
      else if ((e.ctrlKey || e.metaKey) && e.key === '0') setZoom(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // What was in the middle stays there when the pages change their size
  const middle = useRef(0);
  useEffect(() => {
    const el = room.current!;
    if (middle.current) el.scrollTop = middle.current * el.scrollHeight - el.clientHeight / 2;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [zoom, width]);

  const book = typeof state === 'object' ? state : null;
  const wrong = {
    locked: 'This file has a password. Open it in another program.',
    broken: 'This file is damaged, or isn’t a PDF.',
    gone: 'The file couldn’t be fetched. Your phone may not have it any more.',
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.16 } }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden behind text-white"
      onClick={clickBeside(close)}
      style={{ '--c-bg': '#080b0a' } as React.CSSProperties}
    >
      <header className="flex h-[60px] shrink-0 items-center gap-1 px-3">
        <p className="min-w-0 flex-1 truncate ps-2 text-[14px] font-semibold">
          <bdi>{name}</bdi>
        </p>
        {book && (
          <span className="px-2 text-[14px] text-white/70 tabular-nums">
            {at} of {book.numPages}
          </span>
        )}
        <button type="button" aria-label="Smaller" title="Smaller (Ctrl −)" disabled={!book || zoom === ZOOMS[0]} onClick={() => step(-1)} className={button}>
          <ZoomOut size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button type="button" title="Back to 100% (Ctrl 0)" disabled={!book} onClick={() => setZoom(1)} className="press h-10 w-14 rounded-full text-[14px] text-white/85 tabular-nums outline-none hover:bg-white/10 hover:text-white focus-visible:bg-white/20 disabled:opacity-40">
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" aria-label="Larger" title="Larger (Ctrl +)" disabled={!book || zoom === ZOOMS.at(-1)} onClick={() => step(1)} className={button}>
          <ZoomIn size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        {opens && (
          <button type="button" aria-label="Open in another program" title="Open in another program" onClick={() => openFile(url, name)} className={button}>
            <ExternalLink size={19} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        <button type="button" aria-label="Save" title="Save" onClick={() => saveFile(url, name)} className={button}>
          <Download size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button type="button" aria-label="Close" title="Close (Esc)" onClick={close} className={button}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </header>
      <motion.div
        ref={room}
        tabIndex={0}
        aria-label="Pages"
        initial={{ y: 28 }}
        animate={{ y: 0 }}
        exit={{ y: 28, transition: { duration: 0.16, ease: 'easeIn' } }}
        transition={SPRING_FLUID}
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain outline-none"
        onScroll={(e) => {
          const el = e.currentTarget;
          const line = el.scrollTop + el.clientHeight / 2;
          middle.current = line / el.scrollHeight;
          const pages = el.querySelectorAll<HTMLElement>('[data-page]');
          let low = 0;
          let high = pages.length - 1;
          while (low < high) {
            const mid = (low + high + 1) >> 1;
            if (pages[mid]!.offsetTop <= line) low = mid;
            else high = mid - 1;
          }
          setAt(low + 1);
        }}
      >
        {book ? (
          <div className="mx-auto flex w-max min-w-full flex-col items-center gap-4 px-6 pb-8">
            {Array.from({ length: book.numPages }, (_, i) => (
              <Sheet key={i} book={book} number={i + 1} width={Math.round(width * zoom)} room={room} />
            ))}
          </div>
        ) : (
          <div role="status" className="content-in absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center text-[15px]">
            <p>{state === 'loading' ? <span className="tabular-nums">Getting the file{far}</span> : wrong[state as keyof typeof wrong]}</p>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}

/** One page. It is drawn when it comes near, and forgotten when it is far away. */
function Sheet({ book, number, width, room }: { book: PDFDocumentProxy; number: number; width: number; room: React.RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(1.414);
  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { root: room.current, rootMargin: '150% 0px' });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [room]);
  useEffect(() => {
    const el = box.current!;
    if (!near) {
      el.replaceChildren();
      return;
    }
    let here = true;
    let stop = () => {};
    void (async () => {
      const page = await book.getPage(number);
      if (!here) return;
      const real = page.getViewport({ scale: 1 });
      setRatio(real.height / real.width);
      const sharp = Math.min(window.devicePixelRatio || 1, Math.sqrt(MOST_PIXELS / (width * width * (real.height / real.width))));
      const viewport = page.getViewport({ scale: (width * sharp) / real.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      canvas.style.cssText = 'display:block;width:100%;height:100%';
      const drawing = page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport });
      stop = () => drawing.cancel();
      await drawing.promise;
      // The one before stays until the sharper one is ready
      if (here) el.replaceChildren(canvas);
    })().catch(() => {});
    return () => {
      here = false;
      stop();
    };
  }, [book, number, near, width]);
  return (
    <div
      ref={box}
      data-page={number}
      role="img"
      aria-label={`Page ${number}`}
      className="shrink-0 overflow-hidden rounded-[3px] bg-white"
      style={{ width, height: Math.round(width * ratio) }}
    />
  );
}
