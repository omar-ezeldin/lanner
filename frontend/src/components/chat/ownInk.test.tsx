import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { MessageRecord } from '@/transport';
import { NoticeBar } from '@/components/ui/Notice';
import { useLannerStore } from '@/store/useLannerStore';
import { Bubble } from './Bubble';

// Letters with forty marks on top of each other reach far over the lines above and below
const tall = [...'HELLO'].map((c) => c + '\u030d\u0323'.repeat(20)).join('');

const show = (over: Partial<MessageRecord>) => {
  const message = { id: 'm', chatId: 'c', senderId: 'p', senderName: 'Sara', fromMe: false, kind: 'text', body: tall, createdAt: '2026-01-02T10:00:00Z', status: 'read', reactions: [], ...over } as unknown as MessageRecord;
  return render(<Bubble message={message} isGroup clusterPosition="single" quotedMessage={null} onJumpToMessage={() => {}} onOpenMessage={() => {}} />).container;
};

const kept = (root: ParentNode) => {
  const walk = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  const loose: string[] = [];
  let found = 0;
  while (walk.nextNode()) {
    if (!walk.currentNode.textContent?.includes('\u030d')) continue;
    found++;
    if (!walk.currentNode.parentElement?.closest('.own-ink, .truncate, .overflow-hidden, [class*="line-clamp"]')) loose.push(walk.currentNode.parentElement?.outerHTML.slice(0, 120) ?? '');
  }
  expect(found).toBeGreaterThan(0);
  expect(loose).toEqual([]);
};

it('a message draws nothing over its neighbours', () => kept(show({})));

it('nor does a line of the group, a name or a poll', () => {
  kept(show({ kind: 'system' }));
  kept(show({ senderName: tall }));
  kept(show({ kind: 'poll', body: '', poll: { question: tall, options: [{ id: 'a', label: 'Yes', voterIds: [], votedByMe: false }], allowMultiple: false } } as unknown as Partial<MessageRecord>));
});

it('nor does a notice', () => {
  useLannerStore.setState({ notice: { id: 1, text: tall } as never });
  kept(render(<NoticeBar above={0} />).container);
});
