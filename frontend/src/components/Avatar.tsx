import { Bookmark, Users } from 'lucide-react';
import { containsArabic } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { getInitials } from '@/lib/format';

/**
 * Warm earthy muted avatar palette aligned with Crafted Warm Minimal.
 * Every swatch guarantees >= 5.2:1 WCAG contrast against #F8F7F4 initials.
 */
export const EARTHY_AVATAR_PALETTE = [
  '#9E4F38',
  '#8A5E22',
  '#366B56',
  '#625173',
  '#45617F',
  '#2D666D',
  '#66652F',
  '#8A4560',
] as const;

export function getEarthyColor(seed: string): string {
  // FNV-1a and a final mix: a plain sum gave half the list the same colour
  let hash = 1734;
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = (hash ^ (hash >>> 13)) >>> 0;
  return EARTHY_AVATAR_PALETTE[hash % EARTHY_AVATAR_PALETTE.length];
}

interface AvatarProps {
  name: string;
  seed?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'circle' | 'squircle';
  isGroup?: boolean;
  isSelfChat?: boolean;
  isOnline?: boolean;
  accountDotColor?: string;
  surfaceRingClass?: string;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-[12.5px]',
  md: 'h-10 w-10 text-[12.5px]',
  lg: 'h-12 w-12 text-[14px]',
  xl: 'h-16 w-16 text-[18px]',
};

const ICON_SIZES: Record<NonNullable<AvatarProps['size']>, number> = {
  xs: 13,
  sm: 15,
  md: 16,
  lg: 19,
  xl: 24,
};

export function Avatar({
  name,
  seed,
  size = 'md',
  shape = 'circle',
  isGroup = false,
  isSelfChat = false,
  isOnline = false,
  accountDotColor,
  surfaceRingClass = 'ring-sidebar',
  className,
}: AvatarProps) {
  const background = getEarthyColor(seed ?? name);
  const initials = getInitials(name);
  const isArabicInitial = containsArabic(initials);

  return (
    <div
      className={cn(
        'relative inline-flex shrink-0 select-none items-center justify-center font-semibold text-[#F8F7F4]',
        isArabicInitial ? 'font-arabic tracking-normal' : 'tracking-normal',
        shape === 'squircle' ? 'rounded-[11px]' : 'rounded-full',
        SIZE_CLASSES[size],
        className,
      )}
      style={{ backgroundColor: background }}
      aria-hidden="true"
    >
      {isSelfChat ? (
        <Bookmark size={ICON_SIZES[size]} strokeWidth={1.65} />
      ) : isGroup ? (
        <Users size={ICON_SIZES[size]} strokeWidth={1.65} />
      ) : (
        <span className="leading-none">{initials}</span>
      )}

      {isOnline && !isSelfChat && !isGroup && (
        <span
          className={cn(
            'absolute -right-0.5 -bottom-0.5 z-10 h-2.5 w-2.5 rounded-full bg-accent ring-2',
            surfaceRingClass,
          )}
        />
      )}

      {accountDotColor && !isOnline && (
        <span
          className={cn(
            'absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2',
            surfaceRingClass,
          )}
          style={{ backgroundColor: accountDotColor }}
        />
      )}
    </div>
  );
}
