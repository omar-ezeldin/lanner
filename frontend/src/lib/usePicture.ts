import { useLannerStore } from '@/store/useLannerStore';

/** Somebody's picture in the open chat; `mine` for the account's own. */
export function usePicture(id: string, mine = id === 'me'): string | undefined {
  return useLannerStore((s) => {
    if (mine) return s.accounts.find((a) => a.id === s.activeAccountId)?.avatarUrl;
    const chat = s.chats.find((c) => c.id === s.activeChatId);
    if (chat && !chat.isGroup) return chat.avatarUrl;
    return chat && s.chatDetailsById[chat.id]?.participants.find((p) => p.id === id)?.avatarUrl;
  });
}
