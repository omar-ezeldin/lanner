import { Bookmark, Users } from 'lucide-react';
import { useState } from 'react';
import { containsArabic } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { getInitials } from '@/lib/format';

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
  const [broken, setBroken] = useState(false);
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
        'inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold leading-none text-white',
        containsArabic(initials) && 'font-arabic',
        className,
      )}
    >
      {url && !broken ? (
        <img
          src={url}
          alt=""
          draggable={false}
          onError={() => setBroken(true)}
          className="h-full w-full object-cover"
        />
      ) : isSelfChat ? (
        <Bookmark size={icon} strokeWidth={1.75} />
      ) : isGroup ? (
        <Users size={icon} strokeWidth={1.75} />
      ) : (
        initials
      )}
    </span>
  );
}
