import { AnimatePresence } from 'motion/react';
import { useEffect, useState } from 'react';
import { PhotoEditor } from '@/components/modals/PhotoEditor';
import { SendTo } from '@/components/modals/SendTo';
import { drawOnto, marksOf, type Mark } from '@/lib/marks';
import { useLannerStore, type Recipient } from '@/store/useLannerStore';

const sentTo = (to: Recipient[]) => (to.length === 1 ? `Sent to ${to[0]!.title}` : `Sent to ${to.length} chats`);

/** Messages that are already in a chat and go out once more: forwarded, or a photo with something drawn on it. */
export function SendAgain() {
  const forwarding = useLannerStore((s) => s.forwarding);
  const setForwarding = useLannerStore((s) => s.setForwarding);
  const forwardMessages = useLannerStore((s) => s.forwardMessages);
  const showNotice = useLannerStore((s) => s.showNotice);
  return (
    <>
      <SendTo
        open={forwarding !== null}
        title={forwarding && forwarding.length > 1 ? `Forward ${forwarding.length} messages` : 'Forward'}
        onClose={() => setForwarding(null)}
        onSend={async (to, _, done) => {
          if (!forwarding) return;
          await forwardMessages(forwarding, to, done);
          setForwarding(null);
          useLannerStore.getState().setSelected(null);
          showNotice(sentTo(to));
        }}
      />
      <EditSent />
    </>
  );
}

function EditSent() {
  const editing = useLannerStore((s) => s.editingPhoto);
  const setEditingPhoto = useLannerStore((s) => s.setEditingPhoto);
  const setLightboxMediaId = useLannerStore((s) => s.setLightboxMediaId);
  const sendToChats = useLannerStore((s) => s.sendToChats);
  const showNotice = useLannerStore((s) => s.showNotice);
  const [size, setSize] = useState<{ url: string; width: number; height: number } | null>(null);
  const [marks, setMarks] = useState<Mark[] | null>(null);
  const url = editing?.url;

  // Drawn in the photo's own pixels, so its real size comes first
  useEffect(() => {
    if (!url) return;
    let gone = false;
    const img = new Image();
    img.src = url;
    img.decode().then(
      () => !gone && setSize({ url, width: img.naturalWidth, height: img.naturalHeight }),
      () => {
        if (gone) return;
        setEditingPhoto(null);
        showNotice('This photo can’t be opened for drawing');
      },
    );
    return () => {
      gone = true;
      setSize(null);
      setMarks(null);
    };
  }, [setEditingPhoto, showNotice, url]);

  const ready = editing && size?.url === url ? { ...editing, ...size! } : null;
  return (
    <>
      <AnimatePresence>
        {ready && (
          <PhotoEditor
            key={ready.mediaId}
            url={ready.url}
            width={ready.width}
            height={ready.height}
            drawing={ready.drawing}
            doneLabel="Send to…"
            covered={marks !== null}
            from={() =>
              document.querySelector(`[data-viewing="${CSS.escape(ready.mediaId)}"]`) ??
              document.querySelector(`[data-photo-id="${CSS.escape(ready.mediaId)}"]`)
            }
            onDone={(drawing) => setMarks(marksOf(drawing))}
            onClose={(unsaved) => {
              setEditingPhoto(null);
              if (unsaved) showNotice('Drawing not kept', () => setEditingPhoto({ ...editing!, drawing: unsaved }));
            }}
          />
        )}
      </AnimatePresence>
      <SendTo
        open={ready !== null && marks !== null}
        title="Send photo"
        first={editing?.chatId}
        withText
        onClose={() => setMarks(null)}
        onSend={async (to, text, done) => {
          if (!ready || !marks) return;
          const file = marks.length > 0 ? await drawOnto({ type: ready.mimeType, name: ready.fileName }, ready.url, marks) : null;
          const fullUrl = file ? URL.createObjectURL(file) : ready.url;
          await sendToChats(to, [
            {
              kind: 'image',
              body: text,
              media: {
                kind: 'image',
                mimeType: file?.type ?? ready.mimeType,
                fileName: file?.name ?? ready.fileName,
                caption: text || undefined,
                sizeBytes: file?.size ?? ready.sizeBytes,
                width: ready.width,
                height: ready.height,
                thumbUrl: fullUrl,
                fullUrl,
              },
            },
          ], done);
          setMarks(null);
          setEditingPhoto(null);
          setLightboxMediaId(null);
          showNotice(sentTo(to));
        }}
      />
    </>
  );
}
