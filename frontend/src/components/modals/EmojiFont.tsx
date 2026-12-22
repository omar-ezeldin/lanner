import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { removeEmojiFont, takeEmojiFile } from '@/lib/emojiFont';

const SOME = '😂❤️😭👍🙏🔥😍🎉';

/** Other emoji, from a font file the person has. */
export function EmojiFont({
  open,
  name,
  onChange,
  onClose,
}: {
  open: boolean;
  /** The file that is used now. */
  name: string | null;
  onChange: (name: string | null) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);

  const take = async (file: File) => {
    setBusy(true);
    setWrong(null);
    const problem = await takeEmojiFile(file);
    setBusy(false);
    setWrong(problem);
    if (!problem) onChange(file.name);
  };

  return createPortal(
    <Dialog open={open} onClose={onClose} title="Emoji" width={420}>
      <div className="px-6 pt-1 pb-6 text-[14px] text-ink2">
        <p aria-hidden="true" className="mb-4 rounded-xl bg-raised py-4 text-center text-[28px] leading-10 whitespace-nowrap">
          {SOME}
        </p>
        <p>
          {name ? (
            <>
              From <bdi className="text-ink">{name}</bdi>, saved on this computer.
            </>
          ) : (
            'These are your computer’s own. Do you have WhatsApp’s emoji as a font file? Choose it, and Lanner shows them everywhere.'
          )}
        </p>
        {wrong && (
          <p role="alert" className="content-in pt-3 text-danger">
            {wrong}
          </p>
        )}
        <input
          ref={input}
          type="file"
          accept=".ttf,.otf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void take(file);
          }}
        />
        <div className="flex justify-end gap-2 pt-5">
          {name && (
            <Button
              disabled={busy}
              onClick={() => {
                setWrong(null);
                removeEmojiFont().then(
                  () => onChange(null),
                  () => setWrong('Couldn’t remove it. Try again.'),
                );
              }}
            >
              Use the computer’s own
            </Button>
          )}
          <Button main={!name} data-first disabled={busy} onClick={() => input.current?.click()}>
            {busy ? 'Reading the file' : name ? 'Choose another' : 'Choose a file'}
          </Button>
        </div>
      </div>
    </Dialog>,
    document.body,
  );
}
