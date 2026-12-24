/**
 * A moving picture runs from when it was first drawn, and nothing can wind it back. Under a new address the browser
 * takes it for a new one, which begins at its first frame. Null when it can't be read; whoever shows it lets go of the
 * address (URL.revokeObjectURL).
 */
export async function pictureFromStart(url: string): Promise<string | null> {
  try {
    const answer = await fetch(url);
    if (!answer.ok) return null;
    const again = URL.createObjectURL(await answer.blob());
    // Ready before it is shown: it must not be late for its sound
    const picture = new Image();
    picture.src = again;
    await picture.decode().catch(() => {});
    return again;
  } catch {
    return null;
  }
}
