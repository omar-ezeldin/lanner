import { X } from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Caret } from '@/components/ui/Caret';
import { Dialog } from '@/components/ui/Dialog';
import { IconButton } from '@/components/ui/IconButton';

const MOST = 12;

export interface PollInput {
  question: string;
  options: string[];
  multiSelect: boolean;
}

/** A question and its answers. There is always one empty line to go on with. */
export function NewPoll({
  open,
  onClose,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  onSend: (poll: PollInput) => Promise<void>;
}) {
  // What was filled in stays when the window is closed by mistake
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiSelect, setMultiSelect] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const filled = options.map((o) => o.trim()).filter(Boolean);
  const twice = new Set(filled).size < filled.length;
  const ready = question.trim() && filled.length >= 2 && !twice && !busy;

  const write = (i: number, text: string) => {
    const next = options.map((o, k) => (k === i ? text : o));
    if (next[next.length - 1]?.trim() && next.length < MOST) next.push('');
    setOptions(next);
  };
  const field = 'focus-ring-in h-10 w-full rounded-full bg-raised px-4 text-[14px] text-ink placeholder:text-ink3';

  return createPortal(
    <Dialog open={open} title="New poll" width={420} onClose={onClose}>
      <form
        ref={formRef}
        className="flex min-h-0 flex-col"
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
          if (e.target.type !== 'text') return;
          // Enter goes to the next line; on the empty last one it goes to the button
          e.preventDefault();
          const all = [...formRef.current!.querySelectorAll<HTMLElement>('input[type=text]')];
          const next = all[all.indexOf(e.target) + 1];
          (next ?? formRef.current!.querySelector<HTMLElement>('[type=submit]'))?.focus();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          setBusy(true);
          setFailed(false);
          onSend({ question: question.trim(), options: filled, multiSelect })
            .then(() => {
              setQuestion('');
              setOptions(['', '']);
              setMultiSelect(false);
            })
            .catch(() => setFailed(true))
            .finally(() => setBusy(false));
        }}
      >
        <div className="min-h-0 overflow-y-auto px-6 pt-3">
          <div className="relative">
            <input
              data-first
              type="text"
              dir="auto"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              aria-label="Question"
              placeholder="What do you want to ask?"
              autoComplete="off"
              className={field}
            />
            <Caret />
          </div>
          <p className="pt-4 pb-2 text-[12px] font-semibold text-green-text">Answers</p>
          {options.map((option, i) => (
            <div key={i} className="content-in relative mb-2 flex items-center gap-1">
              <input
                type="text"
                dir="auto"
                value={option}
                onChange={(e) => write(i, e.target.value)}
                aria-label={`Answer ${i + 1}`}
                placeholder={i < 2 ? `Answer ${i + 1}` : 'Another answer'}
                autoComplete="off"
                className={field}
              />
              <Caret />
              {options.length > 2 && option && (
                <IconButton
                  label={`Remove answer ${i + 1}`}
                  size={32}
                  onClick={() => {
                    const next = options.filter((_, k) => k !== i);
                    if (next[next.length - 1]?.trim()) next.push('');
                    while (next.length < 2) next.push('');
                    setOptions(next);
                  }}
                >
                  <X size={16} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
              )}
            </div>
          ))}
        </div>
        <div className="shrink-0 px-6 pt-2 pb-5">
          <button
            type="button"
            role="switch"
            aria-checked={multiSelect}
            onClick={() => setMultiSelect((on) => !on)}
            className="focus-ring-in flex h-11 w-full items-center rounded-xl text-start text-[14px]"
          >
            <span className="flex-1">People can choose more than one</span>
            <span className={`fade relative h-6 w-10 rounded-full ${multiSelect ? 'bg-green' : 'bg-ink3'}`}>
              <span
                className="travel absolute top-1 left-1 h-4 w-4 rounded-full bg-panel"
                style={{ transform: multiSelect ? 'translateX(16px)' : 'none' }}
              />
            </span>
          </button>
          {(failed || twice) && (
            <p role="alert" className="pt-1 text-[14px] text-danger">
              {twice ? 'Two answers are the same.' : 'Couldn’t send it. Try again.'}
            </p>
          )}
          <div className="flex justify-end pt-3">
            <button
              type="submit"
              disabled={!ready}
              className="press focus-ring h-10 rounded-full bg-green px-6 text-[14px] font-semibold text-green-ink disabled:opacity-45"
            >
              Send
            </button>
          </div>
        </div>
      </form>
    </Dialog>,
    document.body,
  );
}
