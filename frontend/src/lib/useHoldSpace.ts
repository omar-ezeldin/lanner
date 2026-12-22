import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react';

/** Shorter than this it was a tap, and nothing happens. */
export const HOLD_MS = 300;

/**
 * Space held down in an empty message box. `onStart` once it counts as held,
 * `onRelease` when it is let go, also when the window loses the focus. `onTap` when
 * it was let go before it counted.
 */
export function useHoldSpace(onStart: () => void, onRelease: () => void, onTap?: () => void) {
  const state = useRef<{ timer: number; held: boolean } | null>(null);
  const now = useRef({ onStart, onRelease, onTap });
  useEffect(() => {
    now.current = { onStart, onRelease, onTap };
  });

  useEffect(() => {
    const letGo = (tapped = false) => {
      const at = state.current;
      if (!at) return;
      state.current = null;
      window.clearTimeout(at.timer);
      if (at.held) now.current.onRelease();
      else if (tapped) now.current.onTap?.();
    };
    const up = (e: globalThis.KeyboardEvent) => {
      if (e.code === 'Space') letGo(true);
    };
    window.addEventListener('keyup', up, true);
    const away = () => letGo();
    window.addEventListener('blur', away);
    return () => {
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', away);
      if (state.current) window.clearTimeout(state.current.timer);
      state.current = null;
    };
  }, []);

  /** For the box while it is empty. True when the key was taken. */
  return useCallback((e: KeyboardEvent): boolean => {
    if (e.code !== 'Space' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) {
      // Another key before it counted: somebody is typing
      if (state.current && !state.current.held) {
        window.clearTimeout(state.current.timer);
        state.current = null;
      }
      return false;
    }
    if (!e.repeat && !state.current) {
      const at = { timer: 0, held: false };
      at.timer = window.setTimeout(() => {
        at.held = true;
        now.current.onStart();
      }, HOLD_MS);
      state.current = at;
    }
    return true;
  }, []);
}
