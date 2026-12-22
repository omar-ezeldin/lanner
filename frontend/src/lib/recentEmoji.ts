const KEY = 'lanner.recent-emoji';

export function recentEmoji(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((e) => typeof e === 'string') : [];
  } catch {
    return [];
  }
}

export function noteEmoji(emoji: string): void {
  const next = [emoji, ...recentEmoji().filter((e) => e !== emoji)].slice(0, 16);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private window: no recent ones, nothing else is lost
  }
}
