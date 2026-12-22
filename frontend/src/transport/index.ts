import { MockEngine, type MockEngineOptions } from './mockEngine';
import { fitIntoWindow, openEngine, withDesktop } from './desktop';
import type { Transport } from './types';
import { WsTransport, type WsTransportOptions } from './wsTransport';

export * from './types';
export { WsTransport, type WsTransportOptions };
export type { MockEngineOptions };

export type TransportMode = 'mock' | 'ws';

export interface CreateTransportOptions extends MockEngineOptions, WsTransportOptions {
  mode?: TransportMode;
}

/**
 * Factory returning a `Transport`: the made-up `MockEngine`, or `WsTransport` when
 * `VITE_TRANSPORT_MODE === 'ws'` (or `options.mode === 'ws'`). The installed app has
 * the engine inside and uses `openTransport`.
 *
 * UI components and Zustand stores must import only from `@/transport` — never
 * directly from `./mockEngine`.
 */
export function createTransport(options?: CreateTransportOptions): Transport {
  const envMode = import.meta.env.VITE_TRANSPORT_MODE as string | undefined;
  const mode: TransportMode = options?.mode ?? (envMode === 'ws' ? envMode : 'mock');

  if (mode === 'ws') {
    return new WsTransport(options);
  }
  return new MockEngine({ empty: typeof location !== 'undefined' && location.search.includes('first=1'), ...options });
}

/** The one this build is for. The installed app has to ask where its engine is first. */
export async function openTransport(): Promise<Transport> {
  if (import.meta.env.VITE_TRANSPORT_MODE !== 'desktop') return createTransport();
  fitIntoWindow();
  return withDesktop(await openEngine());
}
