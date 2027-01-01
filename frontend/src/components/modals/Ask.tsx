import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Caret } from '@/components/ui/Caret';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/cn';
import { useLannerStore, type Question } from '@/store/useLannerStore';

/** Only for what can't be taken back, or needs a name. */
export function Ask() {
  const question = useLannerStore((s) => s.question);
  const ask = useLannerStore((s) => s.ask);
  return createPortal(
    <Dialog open={question !== null} title={question?.title ?? ''} width={400} onClose={() => ask(null)}>
      {question && <Body question={question} onDone={() => ask(null)} />}
    </Dialog>,
    document.body,
  );
}

function Body({ question, onDone }: { question: Question; onDone: () => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ready = !question.field || value.trim().length > 0;
  return (
    <form
      className="px-6 pt-1 pb-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || busy) return;
        setBusy(true);
        Promise.resolve(question.run(value.trim())).then(onDone, () => {
          setBusy(false);
          setFailed(true);
        });
      }}
    >
      <p className="own-ink text-[14px] leading-5 text-ink2">{question.text}</p>
      {question.field && (
        <div className="relative mt-4">
          <input
            data-first
            dir="auto"
            value={value}
            maxLength={24}
            onChange={(e) => setValue(e.target.value)}
            aria-label={question.field}
            placeholder={question.field}
            autoComplete="off"
            className="focus-ring-in h-10 w-full rounded-full bg-raised px-4 text-[14px] text-ink placeholder:text-ink3"
          />
          <Caret />
        </div>
      )}
      {failed && (
        <p role="alert" className="mt-3 text-[14px] text-danger">
          That didn’t work. Try again.
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          // The safe answer has the focus
          data-first={question.field ? undefined : true}
          onClick={onDone}
          className="press focus-ring h-10 rounded-full bg-raised px-5 text-[14px] font-semibold text-ink hover:bg-hover"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!ready || busy}
          className={cn(
            'press focus-ring h-10 min-w-0 truncate rounded-full px-5 text-[14px] font-semibold disabled:opacity-45',
            question.danger ? 'bg-danger text-bg' : 'bg-green text-green-ink',
          )}
        >
          {question.action}
        </button>
      </div>
    </form>
  );
}
