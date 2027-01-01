import { AnimatePresence } from 'motion/react';
import { useEffect, useRef } from 'react';
import { focusMessageBox } from '@/lib/focus';
import { usePopPresence } from '@/motion/usePopPresence';
import { DELETE_UNDO_MS, useLannerStore, type Notice } from '@/store/useLannerStore';

/** What just happened, and the way back. Rises from the bottom and sinks again. */
export function NoticeBar({ above }: { above: number }) {
  const notice = useLannerStore((s) => s.notice);
  return (
    <div
      role="status"
      aria-live="polite"
      // Over the message box however tall it is: attached photos stay in reach
      className="travel pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center"
      style={{ transform: `translateY(${-above - 16}px)` }}
    >
      <AnimatePresence>
        {notice && <NoticeBody key={notice.id} notice={notice} />}
      </AnimatePresence>
    </div>
  );
}

function NoticeBody({ notice }: { notice: Notice }) {
  const { ref } = usePopPresence<HTMLDivElement>('translateY(28px) scale(0.96)');
  const hideNotice = useLannerStore((s) => s.hideNotice);
  const held = useRef(false);
  const button = notice.undo ? { label: 'Undo', run: notice.undo } : notice.next;

  useEffect(() => {
    let timer = 0;
    const wait = (ms: number) => {
      timer = window.setTimeout(() => {
        if (held.current && !notice.undo) wait(1000);
        else if (useLannerStore.getState().notice?.id === notice.id) hideNotice();
      }, ms);
    };
    // Never longer than the undo behind it works
    wait(DELETE_UNDO_MS - 300);
    return () => window.clearTimeout(timer);
  }, [hideNotice, notice]);

  return (
    <div
      ref={ref}
      onPointerEnter={() => (held.current = true)}
      onPointerLeave={() => (held.current = false)}
      className="pointer-events-auto absolute bottom-0 flex min-h-11 w-max max-w-[calc(100vw-24px)] items-center gap-2 rounded-xl bg-ink py-1.5 ps-4 pe-1.5 text-[14px] text-bg shadow-(--c-shadow)"
    >
      <span className={button ? 'own-ink' : 'own-ink pe-2.5'}><bdi>{notice.text}</bdi></span>
      {button && (
        <button
          type="button"
          onClick={() => {
            // First, or it would hide what the button says next
            hideNotice();
            button.run();
            focusMessageBox();
          }}
          className="press h-8 shrink-0 rounded-lg px-3 font-semibold whitespace-nowrap underline underline-offset-4 outline-none hover:bg-bg/10 focus-visible:bg-bg/15"
        >
          {button.label}
        </button>
      )}
    </div>
  );
}
