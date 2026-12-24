import { useEffect } from 'react';
import { keepMicrophone, microphoneKnown } from '@/lib/recorder';
import { isLooking } from '@/store/useLannerStore';

/** A look at another window doesn't turn it off and on again. */
const LEFT_AFTER_MS = 10_000;

/** While `on`, the microphone stays open as long as somebody is in front of the window (`keepMicrophone`). */
export function useReadyMicrophone(on: boolean): void {
  useEffect(() => {
    if (!on || !microphoneKnown()) return;
    let leaving = 0;
    let open = false;
    const start = () => {
      open = true;
      // Unplugged or taken by another program: the next recording asks again and says why
      keepMicrophone(true).catch(() => {
        open = false;
      });
    };
    const look = () => {
      window.clearTimeout(leaving);
      if (isLooking()) {
        if (!open) start();
      } else {
        leaving = window.setTimeout(() => {
          open = false;
          void keepMicrophone(false);
        }, LEFT_AFTER_MS);
      }
    };
    // Another microphone may be the usual one now
    const changed = () => open && start();
    look();
    window.addEventListener('focus', look);
    window.addEventListener('blur', look);
    document.addEventListener('visibilitychange', look);
    navigator.mediaDevices?.addEventListener?.('devicechange', changed);
    return () => {
      window.clearTimeout(leaving);
      window.removeEventListener('focus', look);
      window.removeEventListener('blur', look);
      document.removeEventListener('visibilitychange', look);
      navigator.mediaDevices?.removeEventListener?.('devicechange', changed);
      void keepMicrophone(false);
    };
  }, [on]);
}
