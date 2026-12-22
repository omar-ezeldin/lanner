import { formatCount } from '@/lib/format';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatId } from '@/transport';

/** The whole chat as a file in the downloads. */
export async function saveChat(chatId: ChatId, format: 'json' | 'html'): Promise<void> {
  const { exportChat, saveText, showNotice, opensFiles } = useLannerStore.getState();
  try {
    const result = await exportChat(chatId, format, true);
    if (!result) return;
    const kept = await saveText(result.exportContent, result.fileName, format === 'json' ? 'application/json' : 'text/html');
    // The app says it itself, with a way to the folder
    if (kept && !opensFiles) showNotice(`Saved ${formatCount(result.messageCount)} messages to your downloads`);
  } catch {
    showNotice('Couldn’t save the chat. Try again.');
  }
}
