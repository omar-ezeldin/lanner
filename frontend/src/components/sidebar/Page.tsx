import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconButton } from '@/components/ui/IconButton';
import { focusMessageBox } from '@/lib/focus';
import { useSlidePresence } from '@/motion/useSlidePresence';

/** A page over the chat list. One inside another (`inside`) comes from the other side, and leads back to it. */
export function Page({
  title,
  onBack,
  inside = false,
  children,
}: {
  title: string;
  onBack: () => void;
  inside?: boolean;
  children: ReactNode;
}) {
  const { ref } = useSlidePresence<HTMLElement>('x', inside ? 1 : -1);
  return (
    <section ref={ref} aria-label={title} className="absolute inset-0 z-20 flex flex-col bg-panel">
      <header className="flex h-[60px] shrink-0 items-center gap-1 px-2.5">
        <IconButton
          label={inside ? 'Back' : 'Back to chats'}
          onClick={() => {
            onBack();
            if (!inside) focusMessageBox();
          }}
        >
          <ArrowLeft size={20} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <h2 className="text-[20px] font-semibold text-ink">{title}</h2>
      </header>
      {children}
    </section>
  );
}
