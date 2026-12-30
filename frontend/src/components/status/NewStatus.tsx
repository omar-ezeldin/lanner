import { Image as ImageIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { statusTextSize } from '@/components/status/StatusViewer';
import { Button } from '@/components/ui/Button';
import { Caret } from '@/components/ui/Caret';
import { Dialog } from '@/components/ui/Dialog';
import { asMedia, readAttached, release, type Attached } from '@/lib/attached';
import { cn } from '@/lib/cn';
import { useLannerStore } from '@/store/useLannerStore';

/** White letters on each are 5:1 or more. */
const COLOURS = [
  ['Green', '#1f6f54'], ['Blue', '#2a5d8a'], ['Violet', '#6b4a8f'], ['Rose', '#8c3f5c'],
  ['Rust', '#8c4a2a'], ['Olive', '#5f6330'], ['Teal', '#22626a'], ['Grey', '#3a4248'],
] as const;
const MAX_LETTERS = 700;

/** Words on a colour, or a photo or a video with words under it. What was typed stays when it is closed. */
export function NewStatus() {
  const open = useLannerStore((s) => s.postingStatus);
  const setOpen = useLannerStore((s) => s.setPostingStatus);
  const accountId = useLannerStore((s) => s.activeAccountId);
  const [text, setText] = useState('');
  const [colour, setColour] = useState<string>(COLOURS[0][1]);
  const [file, setFile] = useState<Attached | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const pick = useRef<HTMLInputElement>(null);

  const drop = () => {
    if (file) release(file);
    setFile(null);
  };
  // What was written for one number isn't posted on another
  useEffect(() => {
    setText('');
    setFile(null);
    setFailed('');
  }, [accountId]);

  const choose = async (chosen?: File) => {
    if (!chosen) return;
    const read = await readAttached(chosen, false);
    if (read.kind === 'document' || read.kind === 'audio') {
      release(read);
      setFailed('Only a photo or a video can be posted.');
      return;
    }
    setFailed('');
    if (file) release(file);
    setFile(read);
  };
  const post = async () => {
    if (busy || (!text.trim() && !file)) return;
    setBusy(true);
    setFailed('');
    const { postStatus, showNotice } = useLannerStore.getState();
    try {
      await postStatus({ body: text.trim(), background: file ? undefined : colour, media: file ? asMedia(file, text.trim()) : undefined });
      setText('');
      // Its address is still what the own status shows in the demo
      setFile(null);
      setOpen(false);
      showNotice('Posted for 24 hours');
    } catch (error) {
      setFailed(error instanceof Error && error.message ? error.message : 'This wasn’t posted. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const words = (
    <textarea
      data-first={open || undefined}
      dir="auto"
      value={text}
      maxLength={MAX_LETTERS}
      aria-label={file ? 'Words under it' : 'Your status'}
      placeholder={file ? 'Add some words' : 'Write something'}
      rows={1}
      onChange={(e) => setText(e.target.value)}
      onPaste={(e) => {
        const [pasted] = e.clipboardData.files;
        if (!pasted) return;
        e.preventDefault();
        void choose(pasted);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void post();
      }}
      className={cn(
        'resize-none bg-transparent outline-none',
        file
          ? 'h-11 w-full px-4 py-[11px] text-[15px] leading-[22px] text-ink placeholder:text-ink3'
          : cn('col-start-1 row-start-1 h-full w-full overflow-hidden text-center font-semibold text-white break-words placeholder:text-white/75', statusTextSize(text)),
      )}
    />
  );

  return createPortal(
    <Dialog open={open} title="New status" width={420} onClose={() => setOpen(false)}>
      <div className="px-5 pb-5">
        {file ? (
          <>
            <div className="content-in relative flex h-[300px] items-center justify-center overflow-hidden rounded-2xl bg-[#101513]">
              {file.kind === 'video' ? (
                <video src={file.url} poster={file.thumbUrl} controls muted className="h-full w-full object-contain" />
              ) : (
                <img src={file.url} alt="" className="h-full w-full object-contain" />
              )}
              <button type="button" aria-label="Take it out" onClick={drop} className="press focus-ring absolute top-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/80">
                <X size={18} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
            <div className="relative mt-3 flex rounded-full bg-raised focus-within:outline-2 focus-within:outline-green-text">
              {words}
              <Caret />
            </div>
          </>
        ) : (
          <div className="grid h-[300px] items-center overflow-y-auto rounded-2xl px-7 py-6 transition-colors duration-200" style={{ backgroundColor: colour }} onClick={(e) => e.currentTarget.querySelector('textarea')?.focus()}>
            <div className="relative grid">
              {/* The same words unseen, for the height */}
              <p aria-hidden="true" dir="auto" className={cn('invisible col-start-1 row-start-1 text-center font-semibold break-words whitespace-pre-wrap', statusTextSize(text))}>
                {`${text || ' '}\u200b`}
              </p>
              {words}
            </div>
          </div>
        )}
        <div className="mt-3 flex min-h-10 items-center gap-1">
          {!file && (
            <div role="radiogroup" aria-label="Colour" className="flex flex-1 flex-wrap">
              {COLOURS.map(([name, value]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={value === colour}
                  aria-label={name}
                  title={name}
                  onClick={() => setColour(value)}
                  className="press focus-ring-in flex h-9 w-8 items-center justify-center rounded-full"
                >
                  <span className="relative h-5 w-5 rounded-full" style={{ backgroundColor: value }}>
                    <span className="travel absolute -inset-1 rounded-full border-2 border-ink" style={{ opacity: value === colour ? 1 : 0, transform: value === colour ? 'none' : 'scale(0.7)' }} />
                  </span>
                </button>
              ))}
            </div>
          )}
          <Button className="ms-auto px-4" onClick={() => pick.current?.click()}>
            <ImageIcon size={17} strokeWidth={1.75} aria-hidden="true" />
            {file ? 'Another one' : 'Photo'}
          </Button>
          <input
            ref={pick}
            type="file"
            accept="image/*,video/*"
            hidden
            onChange={(e) => {
              void choose(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
        {failed && (
          <p role="alert" className="content-in pt-2 text-[14px] leading-5 text-danger">
            {failed}
          </p>
        )}
        <div className="mt-3 flex items-center gap-4">
          <p className="flex-1 text-[12px] leading-4 text-ink2">Who sees it is set on your phone, under status privacy.</p>
          <Button main disabled={busy || (!text.trim() && !file)} onClick={() => void post()}>
            {busy ? 'Posting' : 'Post'}
          </Button>
        </div>
      </div>
    </Dialog>,
    document.body,
  );
}
