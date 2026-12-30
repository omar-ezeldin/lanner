import { copyText } from '@/lib/copy';
import { NOT_DONE, useLannerStore } from '@/store/useLannerStore';
import type { ChatSummary } from '@/transport';

/** What the chat's menus and its details both offer. Each asks first when it can't be undone. */

export async function toggleBlock(chat: ChatSummary) {
  const s = useLannerStore.getState();
  const was = Boolean(chat.isBlocked);
  try {
    await s.updateChat(chat.id, { isBlocked: !was });
  } catch {
    s.showNotice(NOT_DONE); // or somebody seems blocked who isn't
    return;
  }
  // In the open chat the bar at the bottom says it, with the way back
  if (useLannerStore.getState().activeChatId === chat.id) return;
  s.showNotice(`${chat.title} ${was ? 'unblocked' : 'blocked'}`, () => void s.updateChat(chat.id, { isBlocked: was }).catch(() => s.showNotice(NOT_DONE)));
}

export async function copyNumber(chat: ChatSummary) {
  const s = useLannerStore.getState();
  const number = await s.getPhoneNumber(chat.id);
  if (number) copyText(number, 'Number copied');
  else s.showNotice('This number isn’t known');
}

export function askNewLabel(chat: ChatSummary) {
  const s = useLannerStore.getState();
  s.ask({
    title: 'New label',
    text: 'Labels are only for you and stay on this computer. Each one gets its own button above the chats.',
    field: 'Name of the label',
    action: `Add to ${chat.title}`,
    run: (name) => s.updateChat(chat.id, { labels: [...new Set([...(chat.labels ?? []), name])] }),
  });
}

export function askClear(chat: ChatSummary) {
  const s = useLannerStore.getState();
  s.ask({
    title: `Clear the chat with ${chat.title}?`,
    text: 'All its messages go away for you, and can’t be brought back. Others keep theirs.',
    action: 'Clear chat',
    danger: true,
    run: async () => {
      await s.clearChat(chat.id);
      s.showNotice('Chat cleared');
    },
  });
}

export const canLeave = (chat: ChatSummary) => chat.isGroup && !chat.hasLeft;

/** Leaves a group; a chat with a person, or a group that was left, is deleted. */
export function askLeaveOrDelete(chat: ChatSummary) {
  const s = useLannerStore.getState();
  if (canLeave(chat)) {
    s.ask({
      title: `Leave ${chat.title}?`,
      text: 'You get no new messages from this group. What was written stays here. To come back, somebody has to add you.',
      action: 'Leave group',
      danger: true,
      run: () => s.leaveGroup(chat.id),
    });
    return;
  }
  s.ask({
    title: `Delete the chat with ${chat.title}?`,
    text: 'The chat and its messages go away for you, and can’t be brought back.',
    action: 'Delete chat',
    danger: true,
    run: async () => {
      await s.deleteChat(chat.id);
      s.showNotice('Chat deleted');
    },
  });
}
