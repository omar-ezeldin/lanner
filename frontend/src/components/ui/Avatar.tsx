import { Bookmark, User, Users } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { containsArabic } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { getInitials, isNumber } from '@/lib/format';
import { useLannerStore } from '@/store/useLannerStore';
import { asked, onPictureRound, pictureRound } from '@/lib/pictures';

/** White letters on each are 5:1 or more. */
const TONES = [
  '#8c4a38', '#7a5a24', '#2f6b52', '#5d5276', '#3f5f80', '#2a666c', '#5f6330', '#84455f',
] as const;

export function toneFor(seed: string): string {
  // FNV-1a and a final mix: a plain sum gave half the list the same colour
  let hash = 1734;
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = (hash ^ (hash >>> 13)) >>> 0;
  return TONES[hash % TONES.length];
}

interface AvatarProps {
  name: string;
  seed?: string;
  url?: string;
  size?: number;
  isGroup?: boolean;
  isSelfChat?: boolean;
  className?: string;
}

/** A picture that opens when it is pressed. Without one there is nothing to open. */
export function BigAvatar(props: AvatarProps) {
  const [, again] = useState(0);
  const there = props.url && asked.get(props.url) !== false;
  if (!there) return <Avatar {...props} />;
  return (
    <button
      type="button"
      aria-label={`Open the picture of ${props.name}`}
      title="Open the picture"
      onClick={() => (asked.get(props.url!) === false ? again((n) => n + 1) : useLannerStore.getState().setFace({ name: props.name, url: props.url! }))}
      className="press focus-ring shrink-0 rounded-full"
    >
      <Avatar {...props} />
    </button>
  );
}

/** A person's or a group's picture; initials when there is none. */
export function Avatar({
  name,
  seed,
  url,
  size = 48,
  isGroup = false,
  isSelfChat = false,
  className,
}: AvatarProps) {
  const [, answered] = useState(0);
  useSyncExternalStore(onPictureRound, pictureRound);
  const has = url ? asked.get(url) : false;
  const tell = (there: boolean) => {
    if (!url || asked.get(url) === there) return;
    asked.set(url, there);
    answered((n) => n + 1);
  };
  const initials = getInitials(name);
  const icon = Math.round(size * 0.42);
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.34)),
        backgroundColor: toneFor(seed ?? name),
      }}
      className={cn(
        'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold leading-none text-white',
        containsArabic(initials) && 'font-arabic',
        className,
      )}
    >
      {isSelfChat ? (
        <Bookmark size={icon} strokeWidth={1.75} />
      ) : isGroup ? (
        <Users size={icon} strokeWidth={1.75} />
      ) : isNumber(name) ? (
        <User size={icon} strokeWidth={1.75} />
      ) : (
        initials
      )}
      {/* Over the letters, once it is there */}
      {url && has !== false && (
        <img
          src={url}
          alt=""
          draggable={false}
          loading={has ? 'eager' : 'lazy'}
          onLoad={() => tell(true)}
          onError={() => tell(false)}
          className={cn('absolute inset-0 h-full w-full object-cover', !has && 'fade opacity-0')}
        />
      )}
    </span>
  );
}
