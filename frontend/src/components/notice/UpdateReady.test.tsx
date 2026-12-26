import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLannerStore } from '@/store/useLannerStore';
import type { UpdateInfo, UpdateState } from '@/transport';
import { UpdateReady } from './UpdateReady';

const phase = (now: UpdateState['phase'], version = '0.2.0-canary.9') =>
  act(() =>
    useLannerStore.setState((s) => ({
      updateState: { ...s.updateState, phase: now, availableUpdate: { version } as UpdateInfo },
    })),
  );
const card = () => screen.queryByText('A new Lanner is ready');

describe('UpdateReady', () => {
  afterAll(() => void vi.unstubAllGlobals());
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    useLannerStore.setState((s) => ({
      updateModalOpen: false,
      updateState: { ...s.updateState, phase: 'idle', availableUpdate: null },
    }));
  });

  it('comes when the update is downloaded, not before', () => {
    render(<UpdateReady />);
    phase('downloading');
    expect(card()).toBeNull();
    phase('ready');
    expect(card()).not.toBeNull();
  });

  it('stays away after X, also for a newer version and after a new start', async () => {
    const { unmount } = render(<UpdateReady />);
    phase('ready');
    fireEvent.click(screen.getByRole('button', { name: 'Remind me tomorrow' }));
    await waitFor(() => expect(card()).toBeNull());
    phase('ready', '0.2.0-canary.10');
    expect(card()).toBeNull();
    unmount();
    render(<UpdateReady />);
    expect(card()).toBeNull();
  });

  it('asks again a day later', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<UpdateReady />);
      phase('ready');
      fireEvent.click(screen.getByRole('button', { name: 'Remind me tomorrow' }));
      await waitFor(() => expect(card()).toBeNull());
      act(() => void vi.advanceTimersByTime(24 * 60 * 60 * 1000));
      expect(card()).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('restarts, and opens the Updates window when that fails', async () => {
    const applyUpdate = vi.fn().mockRejectedValue(new Error('no'));
    useLannerStore.setState({ applyUpdate });
    render(<UpdateReady />);
    phase('ready');
    fireEvent.click(screen.getByRole('button', { name: 'Restart now' }));
    await waitFor(() => expect(useLannerStore.getState().updateModalOpen).toBe(true));
    expect(applyUpdate).toHaveBeenCalledOnce();
  });
});
