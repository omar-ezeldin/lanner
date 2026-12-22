import { formatDuration } from '@/lib/format';
import type { MessageRecord } from '@/transport';

/** A message as one line: in the chat list, in a quote, above the message box. */
export function messagePreview(message: MessageRecord): string {
  if (message.deleted) {
    return message.fromMe ? 'You deleted this message' : 'This message was deleted';
  }
  const text = message.body.trim() || message.media?.caption?.trim();
  if (message.kind === 'poll') return message.poll?.question ?? text ?? 'Poll';
  if (text) return text;
  if (message.voiceNote) return `Voice message, ${formatDuration(message.voiceNote.durationMs)}`;
  if (message.media?.kind === 'image') return 'Photo';
  if (message.media?.kind === 'video') return 'Video';
  return message.media?.fileName ?? 'Attachment';
}
