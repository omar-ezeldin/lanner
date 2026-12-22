import { Avatar } from '@/components/ui/Avatar';
import { usePicture } from '@/lib/usePicture';

/** Somebody of the open chat, of whom only id and name are known. */
export function Face({ id, name, mine, size }: { id: string; name: string; mine?: boolean; size: number }) {
  return <Avatar name={name} seed={id} url={usePicture(id, mine)} size={size} />;
}
