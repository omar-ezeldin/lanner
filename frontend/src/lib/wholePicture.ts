const known = new Map<string, boolean>();

/** Whether a sticker fills its square, as a video does. A drawn one has nothing round it. */
export function fillsItsSquare(picture: HTMLImageElement): boolean {
  const before = known.get(picture.src);
  if (before !== undefined) return before;
  const N = 32;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = N;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g || picture.naturalWidth !== picture.naturalHeight) return false;
  try {
    g.drawImage(picture, 0, 0, N, N);
    const { data } = g.getImageData(0, 0, N, N);
    let solid = 0;
    let all = 0;
    for (let y = 1; y < N - 1; y += 1) {
      for (let x = 1; x < N - 1; x += 1) {
        // Everything the circle shows
        if (Math.hypot(x - N / 2 + 0.5, y - N / 2 + 0.5) > N / 2 - 1) continue;
        all += 1;
        if (data[(y * N + x) * 4 + 3]! > 230) solid += 1;
      }
    }
    const full = solid / all > 0.99;
    known.set(picture.src, full);
    return full;
  } catch {
    return false;
  }
}
