import { MockEngine, type MockEngineOptions } from './mockEngine';
import { fitIntoWindow, withDesktop } from './desktop';
import type { Transport } from './types';
import { WsTransport, type WsTransportOptions } from './wsTransport';

export * from './types';
export { WsTransport, type WsTransportOptions };
export type { MockEngineOptions };

export type TransportMode = 'mock' | 'ws' | 'desktop';

export interface CreateTransportOptions extends MockEngineOptions, WsTransportOptions {
  mode?: TransportMode;
}

/**
 * Factory returning the active `Transport` implementation.
 * Phase 1 defaults to `MockEngine`; Phase 2 selects `WsTransport` when
 * `VITE_TRANSPORT_MODE === 'ws'` (or `options.mode === 'ws'`); Phase 3 uses Wails v3 IPC.
 *
 * UI components and Zustand stores must import only from `@/transport` — never
 * directly from `./mockEngine`.
 */
export function createTransport(options?: CreateTransportOptions): Transport {
  const envMode = import.meta.env.VITE_TRANSPORT_MODE as string | undefined;
  const mode: TransportMode = options?.mode ?? (envMode === 'ws' || envMode === 'desktop' ? envMode : 'mock');

  if (mode === 'ws') {
    return new WsTransport(options);
  }
  if (mode === 'desktop') {
    fitIntoWindow();
    // The made-up engine until the real one is wired in
    return withDesktop(new MockEngine(options));
  }
  return new MockEngine(options);
}
