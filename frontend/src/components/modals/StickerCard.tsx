import { Heart, HeartOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Swap } from '@/components/ui/Swap';
import { stickerPicture } from '@/lib/stickerPicture';
import { useLannerStore } from '@/store/useLannerStore';
import type { StickerInfo, StickerShown } from '@/transport';

/** A sticker by itself: what it's called, who made it, and keeping it. */
export function StickerCard() {
  const sticker = useLannerStore((s) => s.stickerCard);
  const close = useLannerStore((s) => s.setStickerCard);
  return createPortal(
    <Dialog open={sticker !== null} title="Sticker" width={340} onClose={() => close(null)}>
      {sticker && <Body key={sticker.id} sticker={sticker} />}
    </Dialog>,
    document.body,
  );
}

function Body({ sticker }: { sticker: StickerShown }) {
  const { getStickerInfo, setStickerFavorite, showNotice } = useLannerStore.getState();
  const [info, setInfo] = useState<StickerInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    getStickerInfo(sticker.id).then(
      (got) => !gone && setInfo(got),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [getStickerInfo, sticker.id]);

  const keep = async () => {
    if (!info || busy) return;
    const favorite = !info.favorite;
    setBusy(true);
    try {
      await setStickerFavorite(sticker.id, favorite);
      setInfo({ ...info, favorite });
    } catch {
      showNotice(favorite ? 'This sticker couldn’t be saved' : 'This sticker couldn’t be removed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-center px-6 pt-1 pb-6 text-center">
      <img src={stickerPicture(sticker.url)} alt={sticker.label} width={200} height={200} draggable={false} className="h-[200px] w-[200px] object-contain" />
      {/* Its height is there from the start, so nothing moves when the name comes */}
      <div className="flex min-h-[76px] w-full flex-col items-center justify-center py-3">
        {(info || failed) && (
          <div className="content-in w-full">
            <p className="truncate text-[16px] leading-6 font-semibold text-ink">
              <bdi>{info?.name || 'No name in this sticker'}</bdi>
            </p>
            {info?.owner && (
              <p className="truncate text-[14px] leading-5 text-ink2">
                Made by <bdi>{info.owner}</bdi>
              </p>
            )}
            {sticker.sentBy && (
              <p className="truncate text-[14px] leading-5 text-ink2">
                Sent by <bdi>{sticker.sentBy}</bdi>
              </p>
            )}
          </div>
        )}
      </div>
      <Button main={!info?.favorite} data-first disabled={!info || busy} onClick={() => void keep()} className="w-full">
        <Swap id={info?.favorite ? 'on' : 'off'}>
          <span className="flex items-center gap-2">
            {info?.favorite ? <HeartOff size={18} strokeWidth={1.75} /> : <Heart size={18} strokeWidth={1.75} />}
            {info?.favorite ? 'Remove from favorites' : 'Save to favorites'}
          </span>
        </Swap>
      </Button>
      <p className="pt-3 text-[12px] leading-4 text-ink2">Saved on this computer. Your phone’s favorites don’t change.</p>
    </div>
  );
}
