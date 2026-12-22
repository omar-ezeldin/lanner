import { Fragment } from 'react';

const INLINE_TOKEN_REGEX =
  /(`[^`]+`|https?:\/\/[^\s<>)"']+|\b\d+(?:\.\d+)?[×x](?![\p{L}\p{N}]))/gu;

export function renderText(text: string): React.ReactNode {
  const parts = text.split(INLINE_TOKEN_REGEX);
  if (parts.length === 1) {
    return text;
  }
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          dir="ltr"
          style={{ unicodeBidi: 'isolate' }}
          className="rounded-[5px] bg-inset px-1.5 py-0.5 font-mono text-[14px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noreferrer noopener"
          dir="ltr"
          style={{ unicodeBidi: 'isolate' }}
          className="focus-ring rounded-sm text-(--c-link) underline decoration-current/40 underline-offset-2 hover:decoration-current"
        >
          {part}
        </a>
      );
    }
    if (/^\d+(?:\.\d+)?[×x]$/u.test(part)) {
      return (
        <bdi key={idx} dir="ltr" className="tabular-nums">
          {part}
        </bdi>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

