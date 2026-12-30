const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const weekdayFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
});

const shortDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});

const longDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  day: 'numeric',
});

const longDateWithYearFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

const numberFormatter = new Intl.NumberFormat(undefined);
const decimalFormatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
});

export function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return timeFormatter.format(date);
}

export function getDayKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'unknown';
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDayDifference(target: Date, now: Date): number {
  const targetStart = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime();
  const nowStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  return Math.round((nowStart - targetStart) / 86_400_000);
}

export function formatSidebarTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const diffDays = getDayDifference(date, now);
  if (diffDays <= 0) {
    return timeFormatter.format(date);
  }
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (diffDays < 7) {
    return weekdayFormatter.format(date);
  }
  return shortDateFormatter.format(date);
}

export function formatDateSeparator(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const diffDays = getDayDifference(date, now);
  if (diffDays === 0) {
    return 'Today';
  }
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (date.getFullYear() === now.getFullYear()) {
    return longDateFormatter.format(date);
  }
  return longDateWithYearFormatter.format(date);
}

export function formatLastSeen(iso?: string, now: Date = new Date()): string {
  if (!iso) {
    return 'offline';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'offline';
  }
  const diffDays = getDayDifference(date, now);
  const time = timeFormatter.format(date);
  if (diffDays <= 0) {
    return `last seen today at ${time}`;
  }
  if (diffDays === 1) {
    return `last seen yesterday at ${time}`;
  }
  return `last seen ${shortDateFormatter.format(date)}`;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${numberFormatter.format(bytes)}\u00A0B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${decimalFormatter.format(kb)}\u00A0KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${decimalFormatter.format(mb)}\u00A0MB`;
  }
  return `${decimalFormatter.format(mb / 1024)}\u00A0GB`;
}

export function formatCount(value: number): string {
  return numberFormatter.format(value);
}

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const ARABIC_STRIP_REGEX = /[\u0640\u064B-\u065F\u0670]/g;

export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(ARABIC_STRIP_REGEX, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

/** Somebody without a name is called by their number. */
export const isNumber = (name: string) => /^\+[\d\s-]{6,}$/.test(name.trim());

/** Without the ~ of somebody who isn't saved on the phone and chose the name themselves. */
export const bareName = (name: string) => name.replace(/^~\s*(?=\S)/, '');

export function getInitials(name: string): string {
  const cleaned = bareName(name.trim());
  if (!cleaned) {
    return '?';
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (ARABIC_CHAR_REGEX.test(cleaned)) {
    const firstWord = parts[0]?.replace(ARABIC_STRIP_REGEX, '') || parts[0] || cleaned;
    return Array.from(firstWord)[0] ?? '?';
  }
  if (parts.length === 1) {
    return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  }
  const first = Array.from(parts[0])[0] ?? '';
  const second = Array.from(parts[1])[0] ?? '';
  return `${first}${second}`.toUpperCase();
}

/** What to call a file that came without a name. */
export function fileTitle(name: string | undefined, mimeType: string | undefined): string {
  if (name) return name;
  const [kind = '', rest = ''] = (mimeType ?? '').split(';')[0]!.split('/');
  if (kind === 'audio') return 'Audio file';
  if (kind === 'video') return 'Video file';
  if (kind === 'image') return 'Picture';
  if (kind === 'text') return 'Text file';
  return /^[a-z0-9]{2,5}$/.test(rest) ? `${rest.toUpperCase()} file` : 'File without a name';
}

/** What a person is called for short. "عبد" and "Dr." alone are nobody's name. */
export function firstName(name: string): string {
  const [first = '', second] = name.trim().split(/\s+/);
  const half = /^(?:عبد|أبو|ابو|أم|ام|ابن|بنت|آل)$|\.$/.test(first);
  return half && second ? `${first} ${second}` : first;
}
