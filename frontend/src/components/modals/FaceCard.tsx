import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from '@/components/ui/Dialog';
import { useLannerStore } from '@/store/useLannerStore';

/** Somebody's picture, large. The small one stands there until WhatsApp has given the whole. */
export function FaceCard() {
  const face = useLannerStore((s) => s.face);
  const close = useLannerStore((s) => s.setFace);
  return createPortal(
    <Dialog open={face !== null} title={face?.name ?? ''} width={480} onClose={() => close(null)}>
      {face && <Picture key={face.url} {...face} />}
    </Dialog>,
    document.body,
  );
}

function Picture({ name, url }: { name: string; url: string }) {
  const [state, setState] = useState<'loading' | 'there' | 'gone'>('loading');
  const whole = url.startsWith('/api/avatar') ? `${url}&whole=1` : url;
  return (
    <div className="px-4 pb-4">
      <div className="relative aspect-square max-h-[70vh] w-full overflow-hidden rounded-2xl bg-inset">
        <img src={url} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain" />
        <img
          src={whole}
          alt={`Picture of ${name}`}
          draggable={false}
          onLoad={() => setState('there')}
          onError={() => setState('gone')}
          className="fade absolute inset-0 h-full w-full object-contain"
          style={{ opacity: state === 'there' ? 1 : 0 }}
        />
      </div>
      {state === 'gone' && (
        <p role="status" className="content-in pt-3 text-center text-[14px] text-ink2">
          WhatsApp doesn’t give the large one. This is the small one.
        </p>
      )}
    </div>
  );
}
