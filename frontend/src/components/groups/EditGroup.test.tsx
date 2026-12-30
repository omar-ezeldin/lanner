import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { EditGroup } from '@/components/groups/EditGroup';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatDetails } from '@/transport';

afterEach(cleanup);
const group = (id: string, title: string, more = {}) =>
  ({ id, title, isGroup: true, description: '', participants: [{ id: 'me', displayName: 'Me', role: 'admin' }], ...more }) as unknown as ChatDetails;

it('gives a group only what was changed for it', async () => {
  const changeGroup = vi.fn(async () => undefined);
  useLannerStore.setState({ changeGroup } as never);
  const page = (chat: ChatDetails) => <EditGroup chat={chat} open onClose={() => {}} />;
  const { rerender } = render(page(group('a', 'Trip')));
  await userEvent.type(screen.getByDisplayValue('Trip'), ' 2');
  // Another chat comes to the front
  rerender(page(group('b', 'Work')));
  expect(screen.getByDisplayValue('Work')).toBeTruthy();
  // Somebody else renames it while this one is open: that name isn't taken back
  rerender(page(group('b', 'Work 2027')));
  const words = screen.getAllByRole('textbox').at(-1)!;
  await userEvent.type(words, 'hello');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(changeGroup).toHaveBeenCalledWith('b', { description: 'hello' });
});
