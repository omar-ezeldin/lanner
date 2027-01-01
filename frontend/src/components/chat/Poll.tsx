import { Check } from 'lucide-react';
import { getBidiProps } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { formatCount } from '@/lib/format';
import { useLannerStore } from '@/store/useLannerStore';
import type { MessageRecord } from '@/transport';

export function Poll({ message }: { message: MessageRecord }) {
  const votePoll = useLannerStore((s) => s.votePoll);
  const poll = message.poll;
  if (!poll) return null;
  const dir = getBidiProps(poll.question);
  return (
    <div dir={dir.dir} lang={dir.lang} className="w-[300px] max-w-full pt-1">
      <p data-find className="own-ink text-[15px] font-semibold">{poll.question}</p>
      <p className="text-[12px] text-(--meta)">
        {dir.dir === 'rtl'
          ? poll.multiSelect
            ? 'ممكن تختار أكتر من واحد'
            : 'اختار واحد'
          : poll.multiSelect
            ? 'Choose one or more'
            : 'Choose one'}
      </p>
      <div className="mt-2 flex flex-col gap-1">
        {poll.options.map((option) => {
          const votes = option.voterIds.length;
          const share = poll.totalVotes > 0 ? votes / poll.totalVotes : 0;
          return (
            <button
              key={option.id}
              type="button"
              role={poll.multiSelect ? 'checkbox' : 'radio'}
              aria-checked={option.votedByMe}
              onClick={() => void votePoll(message.chatId, message.id, option.id)}
              className="press focus-ring relative block overflow-hidden rounded-lg bg-inset px-2.5 py-2 text-start"
            >
              {/* The share of the votes lies behind the words. It slides, so its corners stay round */}
              <span
                aria-hidden="true"
                className={cn(
                  'travel absolute inset-0 rounded-lg',
                  message.fromMe ? 'bg-ink/15' : 'bg-green/20',
                )}
                style={{ transform: `translateX(${(1 - share) * (dir.dir === 'rtl' ? 100 : -100)}%)` }}
              />
              <span className="relative flex items-center gap-2.5 text-[14px]">
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center border-2 transition-colors',
                    poll.multiSelect ? 'rounded-md' : 'rounded-full',
                    option.votedByMe ? 'border-green bg-green text-green-ink' : 'border-(--meta)',
                  )}
                >
                  <Check
                    size={13}
                    strokeWidth={3}
                    className="travel"
                    style={{ transform: option.votedByMe ? 'none' : 'scale(0.3)', opacity: option.votedByMe ? 1 : 0 }}
                  />
                </span>
                <span className="own-ink flex-1">{option.label}</span>
                <span className="text-[12px] text-(--meta) tabular-nums">{formatCount(votes)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
