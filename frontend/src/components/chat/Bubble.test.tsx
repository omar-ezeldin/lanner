import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { MessageRecord } from '@/transport';
import { Bubble } from './Bubble';

it('a message that couldn’t be read turns into the message when it can', () => {
  const line = { id: 'm', chatId: 'c', senderId: 'p', senderName: 'Sara', fromMe: false, kind: 'system', body: 'This message can’t be read here yet', createdAt: '2026-01-02T10:00:00Z', status: 'read', reactions: [] } as unknown as MessageRecord;
  const show = (message: MessageRecord) => <Bubble message={message} isGroup={false} clusterPosition="single" quotedMessage={null} onJumpToMessage={() => {}} onOpenMessage={() => {}} />;
  const { rerender } = render(show(line));
  rerender(show({ ...line, kind: 'text', body: 'Good morning' }));
  expect(screen.getByText('Good morning')).toBeTruthy();
  rerender(show(line));
  expect(screen.getByText(/can’t be read/)).toBeTruthy();
});
