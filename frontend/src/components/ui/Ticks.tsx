import { AlertCircle, Clock } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { MessageStatus } from '@/transport';

export const TICK_WORDS: Record<MessageStatus, string> = {
  sending: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Not sent',
};

/** One tick sent, two delivered, two in blue read. The second slides out of the first. */
export function Ticks({ status, className }: { status: MessageStatus; className?: string }) {
  if (status === 'sending' || status === 'failed') {
    const Icon = status === 'sending' ? Clock : AlertCircle;
    return (
      <span className={cn('inline-flex', status === 'failed' && 'text-danger', className)}>
        <Icon size={13} strokeWidth={2} aria-hidden="true" />
        <span className="sr-only">{TICK_WORDS[status]}</span>
      </span>
    );
  }
  const two = status !== 'sent';
  return (
    <span className={cn('fade inline-flex', status === 'read' && 'text-(--c-read)', className)}>
      <svg
        width="17"
        height="12"
        viewBox="0 0 17 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.700"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M1.500 6.600 4.400 9.500 10.300 2.500" />
        <path
          className="travel"
          style={{ transform: two ? 'none' : 'translateX(-5px)', opacity: two ? 1 : 0 }}
          d="M7.800 9 8.300 9.500 14.800 2.500"
        />
      </svg>
      <span className="sr-only">{TICK_WORDS[status]}</span>
    </span>
  );
}
