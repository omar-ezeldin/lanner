import { ImageOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { frameOf } from '@/lib/videoFrame';

/**
 * The picture of a photo or a video, for a place that already has a name. A video that came
 * without one shows a frame of itself; a photo that can't be loaded says so.
 */
export function Still({
  kind,
  thumbUrl,
  url,
  previewUrl,
  sizeBytes,
  className,
}: {
  kind: string;
  thumbUrl?: string;
  url?: string;
  /** The tiny blurred one. It stays when there is no other. */
  previewUrl?: string;
  sizeBytes?: number;
  className?: string;
}) {
  const video = kind === 'video';
  const [failed, setFailed] = useState<string | null>(null);
  const [frame, setFrame] = useState<string | null>(null);
  const given = thumbUrl ?? (video ? undefined : url);
  const src = given && failed !== given ? given : frame;
  const wanted = video && url && !previewUrl && !src ? url : null;
  useEffect(() => {
    if (!wanted) return;
    let here = true;
    void frameOf(wanted, sizeBytes).then((there) => here && setFrame(there));
    return () => {
      here = false;
    };
  }, [wanted, sizeBytes]);
  return (
    <>
      {previewUrl && (
        <img src={previewUrl} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover blur-[6px]" />
      )}
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src)}
          className={cn('relative h-full w-full object-cover', src === frame && 'content-in', className)}
        />
      ) : (
        !previewUrl && !video && <ImageOff size={20} strokeWidth={1.75} aria-hidden="true" className="absolute inset-0 m-auto text-ink3" />
      )}
    </>
  );
}
