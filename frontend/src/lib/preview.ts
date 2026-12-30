import { firstName, formatDuration } from '@/lib/format';
import { withoutMarks } from '@/lib/markup';
import type { ChatSummary, MessageRecord } from '@/transport';

/** What can be opened once is only told about. */
export const onceWords = (what: NonNullable<MessageRecord['viewOnce']>) =>
  `View-once ${what === 'voice' ? 'voice message' : what}`;

/** A message as one line: in the chat list, in a quote, above the message box. */
export function messagePreview(message: MessageRecord): string {
  if (message.deleted) {
    return message.fromMe ? 'You deleted this message' : 'This message was deleted';
  }
  if (message.viewOnce) return onceWords(message.viewOnce);
  // What these are called is a description, not a text somebody wrote
  if (!message.body.trim()) {
    if (message.media?.gif) return 'GIF';
    if (message.media?.kind === 'sticker') return 'Sticker';
  }
  // One line shows far less than this
  const text = message.body.trimStart().slice(0, 300).trim() || message.media?.caption?.trimStart().slice(0, 300).trim();
  if (message.kind === 'poll') return message.poll?.question ?? text ?? 'Poll';
  if (text) return withoutMarks(text);
  if (message.voiceNote) return `Voice message, ${formatDuration(message.voiceNote.durationMs)}`;
  if (message.media?.kind === 'image') return 'Photo';
  if (message.media?.kind === 'video') return message.media.round ? 'Video note' : 'Video';
  return message.media?.fileName ?? 'Attachment';
}

/** "Reacted 🍊 to: see you there", in a row of the chat list; null when a message is newer. */
export function reactionPreview(chat: ChatSummary): string | null {
  const r = chat.lastReaction;
  if (!r) return null;
  const who = r.fromMe ? 'You reacted' : chat.isGroup ? `\u2068${firstName(r.senderName)}\u2069 reacted` : 'Reacted';
  // What was written keeps its own direction
  return `${who} ${r.emoji} to: \u2068${messagePreview(r.message)}\u2069`;
}
