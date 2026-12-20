import { MockEngine, type MockEngineOptions } from './mockEngine';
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
 * Factory returning the active `Transport` implementation.
 * Phase 1 defaults to `MockEngine`; Phase 2 selects `WsTransport` when
 * `VITE_TRANSPORT_MODE === 'ws'` (or `options.mode === 'ws'`); Phase 3 uses Wails v3 IPC.
 *
 * UI components and Zustand stores must import only from `@/transport` — never
 * directly from `./mockEngine`.
 */
export function createTransport(options?: CreateTransportOptions): Transport {
  const envMode = import.meta.env.VITE_TRANSPORT_MODE as string | undefined;
  const mode: TransportMode = options?.mode ?? (envMode === 'ws' ? 'ws' : 'mock');

  if (mode === 'ws') {
    return new WsTransport(options);
  }
  return new MockEngine(options);
}
