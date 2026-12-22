/** The favorites an older version kept in the page, once: they move to where the messages are. */
export function takeOldFavorites(accountId: string): string[] {
  const key = `lanner.favorite-stickers.${accountId}`;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    localStorage.removeItem(key);
    return Array.isArray(saved) ? saved.map((c) => c?.url).filter((url) => typeof url === 'string').reverse() : [];
  } catch {
    return [];
  }
}
