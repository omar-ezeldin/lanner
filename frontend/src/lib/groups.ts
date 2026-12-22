import type { ChatDetails } from '@/transport';

/** The code in a link to a WhatsApp group, or nothing. */
export function inviteCode(text: string): string | null {
  return /^\s*(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/(?:invite\/)?([\w-]{10,64})\/?(?:[?#]\S*)?\s*$/.exec(text)?.[1] ?? null;
}

/** What you may do in a group. */
export function rightsIn(chat: ChatDetails | undefined) {
  const me = chat?.participants.find((p) => p.id === 'me');
  const isIn = Boolean(chat?.isGroup && me && !chat.hasLeft);
  const admin = isIn && me?.role === 'admin';
  return { admin, edit: isIn && (admin || !chat?.rules?.adminsEdit), add: isIn && (admin || !chat?.rules?.adminsAdd) };
}

export const notAddedText = (names: string[]) =>
  `${names.length > 2 ? `${names.length} people` : names.join(' and ')} couldn’t be added. Send them the invite link.`;
