import { Fragment } from 'react';
import { cn } from '@/lib/cn';
import { mentionPlace, parseBlocks, type Inline } from '@/lib/markup';
import { channelCode } from '@/lib/channels';
import { inviteCode } from '@/lib/groups';
import { splitMentions } from '@/lib/suggest';
import { useLannerStore } from '@/store/useLannerStore';
import type { Mention } from '@/transport';

/** A name in a text opens their profile. Not a real button: its letters are part of the text and can be selected. */
function Mentioned({ who }: { who: Mention }) {
  const look = 'font-semibold text-(--c-link)';
  if (who.id === 'all') return <bdi className={look}>@{who.name}</bdi>;
  const open = () => useLannerStore.getState().setPersonCard({ id: who.id, name: who.name });
  return (
    <bdi
      role="button"
      tabIndex={0}
      className={cn(look, 'focus-ring cursor-pointer rounded-sm decoration-current/60 underline-offset-2 hover:underline')}
      onClick={() => {
        if (!window.getSelection()?.toString()) open();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        open();
      }}
    >
      @{who.name}
    </bdi>
  );
}

/** A message's text: WhatsApp's marks, links, and the people it mentions, each name in its own direction. */
export function renderText(text: string, mentions?: Mention[]): React.ReactNode {
  const names: Mention[] = [];
  const marked = mentions?.length
    ? splitMentions(text, mentions)
        .map((part) => (typeof part === 'string' ? part : mentionPlace(names.push(part) - 1)))
        .join('')
    : text;
  const blocks = parseBlocks(marked);
  const show = (list: Inline[]): React.ReactNode =>
    list.map((part, i) => {
      switch (part.kind) {
        case 'text':
          return <Fragment key={i}>{part.text}</Fragment>;
        case 'mention':
          return (
            <Mentioned key={i} who={names[part.at]!} />
          );
        case 'bold':
          return (
            <strong key={i} className="font-bold">
              {show(part.inside)}
            </strong>
          );
        case 'italic':
          return <em key={i}>{show(part.inside)}</em>;
        case 'struck':
          return <s key={i}>{show(part.inside)}</s>;
        case 'code':
          return (
            <code
              key={i}
              dir="ltr"
              style={{ unicodeBidi: 'isolate' }}
              className={cn('bg-inset font-mono text-[14px]', part.text.includes('\n') ? 'my-0.5 block rounded-lg px-2.5 py-1.5 text-left' : 'rounded-[5px] box-decoration-clone px-1.5 py-0.5')}
            >
              {part.text}
            </code>
          );
        case 'link':
          return (
            <a
              key={i}
              href={part.text}
              target="_blank"
              rel="noreferrer noopener"
              onClick={(e) => {
                // A link to a group or a channel shows it here, not a web page about it
                const channel = channelCode(part.text);
                if (!channel && !inviteCode(part.text)) return;
                e.preventDefault();
                const { lookAtChannel, setJoining, showNotice } = useLannerStore.getState();
                if (channel) lookAtChannel(channel).catch((error: unknown) => showNotice(error instanceof Error ? error.message : 'Couldn’t open this channel'));
                else setJoining(part.text);
              }}
              dir="ltr"
              style={{ unicodeBidi: 'isolate' }}
              className="focus-ring rounded-sm text-(--c-link) underline decoration-current/40 underline-offset-2 hover:decoration-current"
            >
              {part.text}
            </a>
          );
        case 'size':
          return (
            <bdi key={i} dir="ltr" className="tabular-nums">
              {part.text}
            </bdi>
          );
      }
    });
  if (blocks.length === 1 && blocks[0]!.kind === 'plain') return show(blocks[0]!.inside);
  // In a paragraph, so these are spans
  return blocks.map((block, i) =>
    block.kind === 'plain' ? (
      <span key={i} className="block">
        {show(block.inside)}
      </span>
    ) : block.kind === 'quote' ? (
      <span key={i} className="my-0.5 block border-s-2 border-current/35 ps-2.5 opacity-80">
        {show(block.inside)}
      </span>
    ) : (
      <span key={i} className="flex gap-2">
        <span className="min-w-3 shrink-0 text-end tabular-nums opacity-70">{block.kind === 'number' ? `${block.number}.` : '•'}</span>
        <span className="min-w-0">{show(block.inside)}</span>
      </span>
    ),
  );
}
