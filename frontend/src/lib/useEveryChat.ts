import { useEffect, useMemo, useState } from 'react';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary } from '@/transport';

/** All chats for a search, whatever filter is on, and the archived ones last. Until they are read: those in the list. */
export function useEveryChat(shown: ChatSummary[]): ChatSummary[] {
  const accountId = useLannerStore((s) => s.activeAccountId);
  const listEveryChat = useLannerStore((s) => s.listEveryChat);
  const [all, setAll] = useState<{ accountId: string | null; chats: ChatSummary[] } | null>(null);
  useEffect(() => {
    let stale = false;
    listEveryChat()
      .then((chats) => !stale && setAll({ accountId, chats }))
      .catch(() => {}); // the list that is there will do
    return () => {
      stale = true;
    };
  }, [accountId, listEveryChat]);
  return useMemo(() => {
    if (!all || all.accountId !== accountId) return shown;
    const there = new Set(all.chats.map((c) => c.id));
    const now = new Map(shown.map((c) => [c.id, c]));
    return [...shown.filter((c) => !there.has(c.id)), ...all.chats.map((c) => now.get(c.id) ?? c)];
  }, [accountId, all, shown]);
}
