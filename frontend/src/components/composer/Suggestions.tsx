import { AtSign } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { cn } from '@/lib/cn';
import type { EmojiHit } from '@/lib/suggest';
import type { ChatParticipant, Mention } from '@/transport';

export type Suggestion = ({ kind: 'mention' } & Mention) | ({ kind: 'emoji' } & EmojiHit);

export const LIST_ID = 'composer-suggestions';
export const optionId = (i: number) => `${LIST_ID}-${i}`;

/** Over the message box, which keeps the focus and the keys. */
export function Suggestions({
  items,
  at,
  people,
  onHover,
  onPick,
}: {
  items: Suggestion[];
  at: number;
  people: ChatParticipant[];
  onHover: (i: number) => void;
  onPick: (item: Suggestion) => void;
}) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    ref.current?.children[at]?.scrollIntoView?.({ block: 'nearest' });
  }, [at]);
  const mentions = items[0]?.kind === 'mention';
  return (
    <ul
      ref={ref}
      id={LIST_ID}
      role="listbox"
      aria-label={mentions ? 'People in this chat' : 'Emoji'}
      className="max-h-[300px] scroll-py-1.5 overflow-y-auto overscroll-contain p-1.5"
    >
      {items.map((item, i) => (
        <li
          key={item.kind === 'mention' ? item.id : item.emoji}
          id={optionId(i)}
          role="option"
          aria-selected={i === at}
          // Moved, not only under the pointer when the list opens there
          onPointerMove={() => i !== at && onHover(i)}
          // The cursor stays in the message box
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(item)}
          className={cn(
            'flex cursor-default items-center gap-3 rounded-lg px-2.5 text-[14px] text-ink',
            item.kind === 'mention' ? 'h-11' : 'h-9',
            i === at && 'bg-hover',
          )}
        >
          {item.kind === 'emoji' ? (
            <>
              <span aria-hidden="true" className="w-6 text-center text-[20px] leading-none">
                {item.emoji}
              </span>
              <span className="truncate">{item.name.replaceAll('_', ' ')}</span>
            </>
          ) : item.id === 'all' ? (
            <>
              <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-green-soft text-green-text">
                <AtSign size={17} strokeWidth={2} />
              </span>
              all
              <span className="text-ink2">Everyone in the group</span>
            </>
          ) : (
            <>
              <Avatar name={item.name} seed={item.id} url={people.find((p) => p.id === item.id)?.avatarUrl} size={32} />
              <bdi className="truncate">{item.name}</bdi>
              {item.id === 'me' && <span className="text-ink2">You</span>}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
