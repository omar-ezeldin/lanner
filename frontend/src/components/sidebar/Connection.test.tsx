import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connection } from '@/components/sidebar/Connection';
import { useLannerStore } from '@/store/useLannerStore';
import type { AccountSummary } from '@/transport';

const account: AccountSummary = {
  id: 'a', label: 'Me', displayName: 'Me', phoneNumber: '+15550000001', accentColor: '#fff', avatarColor: '#333',
  connectionState: 'connected', unreadTotal: 0,
};
const show = (change: Partial<AccountSummary>) =>
  act(() => useLannerStore.setState({ accounts: [{ ...account, ...change }], activeAccountId: 'a' }));

describe('Connection', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('says that new messages can’t be saved, and stops when they can', () => {
    show({});
    render(<Connection />);
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.queryByRole('status')).toBeNull();
    show({ heldBack: true });
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.getByRole('status')).toHaveTextContent('New messages can’t be saved. The disk may be full.');
    show({});
    expect(screen.queryByRole('status')).toBeNull();
  });
});
