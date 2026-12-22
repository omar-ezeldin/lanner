import type { ChannelPost } from '@/transport';

/** The code in a link to a channel, or nothing. */
export function channelCode(text: string): string | null {
  return /^\s*(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([\w-]{10,64})(?:[/?#]\S*)?\s*$/.exec(text)?.[1] ?? null;
}

/** The post after you react; an empty emoji takes yours back. */
export function withReaction(post: ChannelPost, emoji: string): ChannelPost {
  const counts = { ...post.counts };
  if (post.myReaction) {
    counts[post.myReaction] = (counts[post.myReaction] ?? 1) - 1;
    if (counts[post.myReaction]! <= 0) delete counts[post.myReaction];
  }
  if (emoji) counts[emoji] = (counts[emoji] ?? 0) + 1;
  return { ...post, counts, myReaction: emoji || undefined };
}
