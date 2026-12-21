const isApple =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The quick-search shortcut as this computer's keyboard shows it. */
export const QUICK_SEARCH_KEYS = isApple ? '⌘K' : 'Ctrl K';
