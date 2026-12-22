import { afterEach, describe, expect, it, vi } from 'vitest';
import { withDesktop } from './desktop';
import { MockEngine } from './mockEngine';
import type { TransportEvent } from './types';

const state = (phase: string, more = {}) => ({
  currentVersion: '0.1.0-canary.1', channel: 'canary', phase, availableUpdate: null, progress: 0, bytesDownloaded: 0, totalBytes: 0, ...more,
});

describe('the installed app', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('asks the program about updates and the engine about everything else', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked: string[] = [];
    let answer = state('up-to-date');
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${path}`);
      return new Response(JSON.stringify(answer));
    });
    const app = withDesktop(new MockEngine());
    expect((await app.getBootstrapSnapshot()).appVersion).toBe('0.1.0-canary.1');
    expect(await app.checkForUpdates()).toBeNull();
    expect((await app.listAccounts()).length).toBeGreaterThan(0);
    expect(asked).toEqual(['GET /api/updater', 'POST /api/updater/check']);

    const heard: TransportEvent[] = [];
    app.subscribe((e) => heard.push(e));
    answer = state('ready', { availableUpdate: { version: '0.1.0-canary.2' }, progress: 100 });
    await vi.advanceTimersByTimeAsync(7_100);
    const updates = heard.filter((e) => e.type.startsWith('update.'));
    expect(updates.map((e) => e.type)).toEqual(['update.available', 'update.progress']);
    answer = state('error', { error: 'No connection' });
    await expect(app.checkForUpdates()).rejects.toThrow('No connection');
    app.destroy();
  });
});
