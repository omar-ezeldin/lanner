import { LannerTransportError } from './types';
import { askNotice } from './notice';
import { WsTransport } from './wsTransport';
import type { DesktopSettings, Speaker, Transport, TransportEvent, UpdateInfo, UpdateState } from './types';

/** How often the window asks how far a download is, and otherwise whether there is something new. */
const BUSY_MS = 400;
const QUIET_MS = 30_000;

type Listener = (event: TransportEvent) => void;

async function call(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<UpdateState> {
  const answer = await fetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!answer.ok) throw new Error(`The app answered ${answer.status}`);
  return (await answer.json()) as UpdateState;
}

type Settings = DesktopSettings & { canary?: boolean; open?: { accountId: string; chatId: string } };

async function file<T>(ask: Record<string, string>): Promise<T | null> {
  const answer = await fetch('/api/desktop/file', { method: 'POST', body: JSON.stringify(ask) });
  if (!answer.ok) {
    const message = (await answer.text()).trim() || 'The file couldn’t be fetched. Try again.';
    throw new LannerTransportError({ code: 'STORAGE', message, retryable: true });
  }
  const text = await answer.text();
  return text ? (JSON.parse(text) as T) : null;
}

async function settings(change?: Partial<DesktopSettings>): Promise<Settings> {
  const answer = await fetch('/api/desktop/settings', change && { method: 'POST', body: JSON.stringify(change) });
  if (!answer.ok) throw new Error(`The app answered ${answer.status}`);
  return (await answer.json()) as Settings;
}

/**
 * In the installed app: updates are the program's own work (desktop/updater), everything
 * else is whatever engine is behind it. The calls stay inside the window, there is no port.
 */
export function withDesktop(engine: Transport): Transport {
  const listeners = new Set<Listener>();
  let seq = 0;
  let last = '';
  let timer = 0;
  let gone = false;

  const tell = (state: UpdateState) => {
    const now = JSON.stringify([state.phase, state.bytesDownloaded, state.availableUpdate?.version]);
    if (now === last) return;
    last = now;
    const head = () => ({ seq: (seq += 1), emittedAt: new Date().toISOString() });
    const update = state.availableUpdate;
    if (!update) return;
    const events: TransportEvent[] = [{ ...head(), type: 'update.available', update }];
    if (['downloading', 'verifying', 'ready', 'restarting', 'error'].includes(state.phase)) {
      events.push({
        ...head(),
        type: 'update.progress',
        version: update.version,
        phase: state.phase as 'downloading' | 'verifying' | 'ready' | 'restarting' | 'error',
        progress: state.progress,
        bytesDownloaded: state.bytesDownloaded,
        totalBytes: state.totalBytes,
        error: state.error,
      });
    }
    for (const event of events) for (const listener of listeners) listener(event);
  };
  const look = async () => {
    window.clearTimeout(timer);
    let wait = QUIET_MS;
    try {
      const state = await call('/api/updater');
      tell(state);
      if (state.phase === 'downloading' || state.phase === 'verifying') wait = BUSY_MS;
    } catch {
      // Asked again later
    }
    if (!gone) timer = window.setTimeout(() => void look(), wait);
  };

  const own: Partial<Transport> = {
    getDesktopSettings: async () => {
      const { keepRunning, notify, notifyText, notifySound, quietOthers, notifyStyle, notifyPlace, notifyScreens, notifySeconds, alongside, canary, screens } = await settings();
      return { keepRunning, notify, notifyText, notifySound, quietOthers, notifyStyle, notifyPlace, notifyScreens, notifySeconds, screens, ...(canary && { alongside }) };
    },
    setDesktopSettings: async (change) => void (await settings(change)),
    getSpeaker: async () => {
      const answer = await fetch('/api/desktop/sound');
      if (!answer.ok) throw new Error('no sound');
      return (await answer.json()) as Speaker;
    },
    quietOthers: async (input) => {
      await fetch('/api/desktop/quiet', { method: 'POST', body: JSON.stringify(input), keepalive: true });
    },
    previewNotification: () => askNotice({ do: 'preview' }),
    openFile: async (input) => void (await file({ do: 'open', ...input })),
    keepFile: (input) => file({ do: 'save', ...input }),
    showKept: async (input) => void (await file({ do: 'show', ...input })),
    getUpdateState: () => call('/api/updater'),
    checkForUpdates: async (): Promise<UpdateInfo | null> => {
      const state = await call('/api/updater/check', 'POST');
      if (state.phase === 'error') throw new Error(state.error);
      return state.availableUpdate;
    },
    downloadUpdate: async () => {
      const state = await call('/api/updater/download', 'POST');
      window.setTimeout(() => void look(), BUSY_MS);
      return state;
    },
    applyUpdate: () => call('/api/updater/apply', 'POST'),
    getBootstrapSnapshot: async () => {
      const [snapshot, state] = await Promise.all([engine.getBootstrapSnapshot(), call('/api/updater')]);
      return { ...snapshot, appVersion: state.currentVersion, channel: state.channel };
    },
    subscribe: (listener) => {
      const stop = engine.subscribe(listener);
      listeners.add(listener);
      if (listeners.size === 1) {
        timer = window.setTimeout(() => void look(), 7_000);
        // Started by pressing a notification
        settings().then(
          ({ open }) => open && listener({ seq: (seq += 1), emittedAt: new Date().toISOString(), type: 'chat.open', ...open }),
          () => {},
        );
      }
      return () => {
        stop();
        listeners.delete(listener);
        if (listeners.size === 0) window.clearTimeout(timer);
      };
    },
    destroy: () => {
      gone = true;
      window.clearTimeout(timer);
      engine.destroy();
    },
  };
  return new Proxy(engine, {
    get(target, key) {
      if (key in own) return own[key as keyof Transport];
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * The engine inside the app. Requests stay in the window; only the events and the files
 * that are handed over go through a port on this computer, with a key made at each start.
 */
export async function openEngine(): Promise<Transport> {
  const answer = await fetch('/api/desktop/engine');
  if (!answer.ok) throw new Error((await answer.text()) || 'The app didn’t start completely.');
  const { address, token } = (await answer.json()) as { address: string; token: string };
  return new WsTransport({
    baseUrl: '',
    wsUrl: `ws://${address}/ws`,
    uploadUrl: `http://${address}/api/uploads`,
    authToken: token,
  });
}

/** What a page does by itself in a browser, and an app of its own must not. */
export function fitIntoWindow(): void {
  // The title bar has the colours of the theme
  const root = document.documentElement;
  const paint = () => {
    const style = getComputedStyle(root);
    const body = JSON.stringify({
      bar: style.getPropertyValue('--c-rail').trim(),
      text: style.getPropertyValue('--c-ink2').trim(),
      dark: root.classList.contains('dark'),
    });
    void fetch('/api/desktop/frame', { method: 'POST', body });
  };
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  // The menu of a web page (Reload, Print) stays away. Text keeps it: copy, paste, spelling
  document.addEventListener('contextmenu', (e) => {
    const at = e.target as Element | null;
    if (!at?.closest?.('input, textarea, [contenteditable]') && !window.getSelection()?.toString()) e.preventDefault();
  });
  // A file dropped beside the chat would replace the whole app
  for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, (e) => e.preventDefault());
  // A link opens in the person's own browser
  const openOutside = (e: MouseEvent) => {
    if (e.type === 'auxclick' && e.button !== 1) return;
    const link = (e.target as Element | null)?.closest?.('a[target="_blank"]');
    if (!(link instanceof HTMLAnchorElement) || e.defaultPrevented) return;
    e.preventDefault();
    void fetch('/api/desktop/open', { method: 'POST', body: JSON.stringify({ url: link.href }) });
  };
  document.addEventListener('click', openOutside);
  document.addEventListener('auxclick', openOutside); // the middle button
}
