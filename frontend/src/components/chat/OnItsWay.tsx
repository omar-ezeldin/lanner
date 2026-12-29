import { useRef, type CSSProperties, type ReactNode } from 'react';
import { fileFacts } from '@/lib/filePreview';
import { formatBytes } from '@/lib/format';
import { cn } from '@/lib/cn';
import { comingOf, useLannerStore } from '@/store/useLannerStore';

/** Which way the file of a message goes at this moment; undefined when it doesn't. */
export type Way = 'out' | 'in' | undefined;

/** In percent. Once it has ended it stays where it was: a file that didn't come isn't whole. */
export function useFar(id: string, way: Way): number {
  const now = useLannerStore((s) => (way === 'out' ? (s.uploads[id] ?? 0) : way === 'in' ? comingOf(s, id) : undefined));
  const last = useRef(0);
  if (typeof now === 'number') last.current = now;
  return last.current;
}

/** How far it is: a ring that closes, and the number in it. */
export function Ring({ id, way, size = 40, className }: { id: string; way: Way; size?: number; className?: string }) {
  const done = useFar(id, way);
  return (
    <span
      role={way ? 'progressbar' : undefined}
      aria-label={way ? (way === 'out' ? 'Sending the file' : 'Getting the file') : undefined}
      aria-valuenow={way ? done : undefined}
      aria-hidden={!way}
      className={cn('far-ring shrink-0 font-semibold tabular-nums', className)}
      style={{ '--done': done, width: size, height: size, fontSize: size * 0.27 } as CSSProperties}
    >
      <i />
      <i />
      <span>{done}%</span>
    </span>
  );
}

/** Over a photo or a video: blurry at first, and sharp when all of it has gone out or come in. */
export function Focus({ id, way, picture }: { id: string; way: Way; picture?: string }) {
  const done = useFar(id, way);
  return (
    <span aria-hidden={!way} className="pointer-events-none absolute inset-0">
      <span className={cn('focus-far absolute inset-0 overflow-hidden', !picture && 'focus-through')} style={{ opacity: way ? 1 - done / 100 : 0 }}>
        {picture && way && <img src={picture} alt="" draggable={false} className="h-full w-full object-cover" />}
      </span>
      <span className="fade absolute inset-0 m-auto grid h-15 w-15 place-items-center rounded-full bg-[#1b211f] text-white" style={{ opacity: way ? 1 : 0 }}>
        <Ring id={id} way={way} size={56} className="far-light" />
      </span>
    </span>
  );
}

/** "PDF, 3 pages, 20 MB"; on its way "PDF, 11 MB of 20 MB". */
export function Facts({ id, way, name, size, pages }: { id: string; way: Way; name?: string; size: number; pages?: number }) {
  const done = useFar(id, way);
  if (!way || !size) return fileFacts(name, size, pages);
  return `${fileFacts(name, (size * done) / 100)} of ${formatBytes(size)}`;
}

/** Over a voice message's pale bars: the same bars in full colour, seen through a window that grows from left to right. */
export function VoiceFar({ id, way, failed, children }: { id: string; way: Way; failed: boolean; children: ReactNode }) {
  const far = useFar(id, way);
  const was = useRef(false);
  if (way) was.current = true;
  if (!was.current) return null;
  // It fills up to its end before it goes; one that didn't get there stays where it was
  const left = way || failed ? 100 - far : 0;
  return (
    <span
      role={way ? 'progressbar' : undefined}
      aria-label={way ? (way === 'out' ? 'Sending the voice message' : 'Getting the voice message') : undefined}
      aria-valuenow={way ? far : undefined}
      aria-hidden={!way}
      className="voice-far pointer-events-none absolute inset-0 overflow-hidden"
      style={{ opacity: way ? 1 : 0 }}
    >
      <span className="absolute inset-0 overflow-hidden" style={{ transform: `translateX(-${left}%)` }}>
        <span className="flex h-full w-full items-center gap-[3.5px]" style={{ transform: `translateX(${left}%)` }}>
          {children}
        </span>
      </span>
    </span>
  );
}
