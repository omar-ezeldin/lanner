import { MockEngine, type MockEngineOptions } from './mockEngine';
import type { Transport } from './types';

export * from './types';

/**
 * Factory returning the active `Transport` implementation.
 * Phase 1 uses `MockEngine`; Phase 2 swaps in `HttpWsTransport`; Phase 3 uses Wails v3 IPC.
 *
 * UI components and Zustand stores must import only from `@/transport` — never
 * directly from `./mockEngine`.
 */
export function createTransport(options?: MockEngineOptions): Transport {
  return new MockEngine(options);
}
