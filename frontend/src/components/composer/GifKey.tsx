import { useState } from 'react';
import { Caret } from '@/components/ui/Caret';
import { useLannerStore } from '@/store/useLannerStore';

/** Where the person's own GIPHY key goes in. A saved key is never shown again. */
export function GifKey({ rejected, onSaved }: { rejected?: boolean; onSaved: () => void }) {
  const setGifKey = useLannerStore((s) => s.setGifKey);
  const [key, setKey] = useState('');
  const [failed, setFailed] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!key.trim()) return;
        setFailed(false);
        setGifKey(key.trim()).then(onSaved, () => setFailed(true));
      }}
      className="text-[13px] leading-[1.45] text-ink2"
    >
      <p role={rejected ? 'alert' : undefined}>
        {rejected
          ? 'GIPHY did not accept this key. Copy it again from '
          : 'GIF search needs a GIPHY key of your own. You get one for free at '}
        <a
          href="https://developers.giphy.com/"
          target="_blank"
          rel="noreferrer"
          className="focus-ring rounded-sm text-link underline underline-offset-2"
        >
          developers.giphy.com
        </a>
        .
      </p>
      <div className="mt-2 flex gap-1.5">
        <div className="relative min-w-0 flex-1">
          <input
            data-first
            dir="ltr"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-label="GIPHY key"
            placeholder="Paste the key"
            autoComplete="off"
            spellCheck={false}
            className="focus-ring-in h-9 w-full rounded-[10px] bg-inset px-3 text-[14px] text-ink placeholder:text-ink3"
          />
          <Caret />
        </div>
        <button
          type="submit"
          disabled={!key.trim()}
          className="press focus-ring h-9 rounded-[10px] bg-green px-3.5 text-[13px] font-semibold text-green-ink disabled:opacity-45"
        >
          Save
        </button>
      </div>
      {failed && (
        <p role="alert" className="mt-1.5 text-danger">
          The key couldn’t be saved. Try again.
        </p>
      )}
    </form>
  );
}
