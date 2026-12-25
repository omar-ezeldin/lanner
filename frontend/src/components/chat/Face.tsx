import { Avatar } from '@/components/ui/Avatar';
import { useLannerStore } from '@/store/useLannerStore';
import type { ChatParticipant } from '@/transport/types';

/** As high as a bubble of one line. */
export const FACE = 33;
/** The column of the pictures in a group: every bubble of somebody else starts after it. */
export const FACE_ROOM = FACE + 14;

const pictures = new WeakMap<ChatParticipant[], Map<string, string | undefined>>();

/** Asked by every message at every change, so not by going through a thousand members. */
function pictureOf(people: ChatParticipant[] | undefined, id: string): string | undefined {
  if (!people) return undefined;
  let all = pictures.get(people);
  if (!all) pictures.set(people, (all = new Map(people.map((p) => [p.id, p.avatarUrl]))));
  return all.get(id);
}

/** Somebody in a group, beside what they write. */
export function Face({ chatId, id, name }: { chatId: string; id: string; name: string }) {
  const url = useLannerStore((s) => pictureOf(s.chatDetailsById[chatId]?.participants, id));
  return <Avatar name={name} seed={id} url={url} size={FACE} />;
}
