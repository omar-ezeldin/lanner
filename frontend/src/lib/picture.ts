/** A picture as a small JPEG that fits into a message; nothing when it can't be read. */
export async function smallJpeg(url: string | undefined, side: number): Promise<string | undefined> {
  if (!url) return undefined;
  try {
    // Through a blob: a picture from another address would lock the canvas
    const blob = await (await fetch(url, { referrerPolicy: 'no-referrer', credentials: 'omit' })).blob();
    const picture = await createImageBitmap(blob);
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const pen = canvas.getContext('2d');
    if (!pen) return undefined;
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    return undefined;
  }
}

/** The middle of a picture as a square JPEG, for a profile or a group. */
export async function squareJpeg(file: Blob, side: number): Promise<string> {
  const picture = await createImageBitmap(file);
  const cut = Math.min(picture.width, picture.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(side, cut);
  const pen = canvas.getContext('2d');
  if (!pen || cut === 0) throw new Error('This picture can’t be opened');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, (picture.width - cut) / 2, (picture.height - cut) / 2, cut, cut, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas.toDataURL('image/jpeg', 0.88);
}
