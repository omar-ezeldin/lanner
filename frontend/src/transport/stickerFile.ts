/** Whether a sticker that didn't load is here now, may still come from the phone, or is gone. */
export async function askForSticker(url: string): Promise<'here' | 'coming' | 'gone'> {
  try {
    const answer = await fetch(url, { cache: 'no-store' });
    if (answer.ok) return 'here';
    return answer.status === 503 || answer.status === 504 ? 'coming' : 'gone';
  } catch {
    return 'coming';
  }
}
