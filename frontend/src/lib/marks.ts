import { getBidiProps } from '@/lib/bidi';

/** What was drawn or written on a photo, in the photo's own pixels. */
export type Mark =
  | { id: number; kind: 'line'; color: string; width: number; points: number[] }
  | { id: number; kind: 'text'; color: string; size: number; x: number; y: number; text: string };

/** Every state of a drawing so far, and which one is shown: undo and redo walk through it. */
export interface Drawing {
  list: Mark[][];
  at: number;
}

export const NO_DRAWING: Drawing = { list: [[]], at: 0 };
export const marksOf = ({ list, at }: Drawing): Mark[] => list[at] ?? [];

export const FONTS = {
  ltr: "'Plus Jakarta Sans', 'IBM Plex Sans Arabic', system-ui, sans-serif",
  rtl: "'IBM Plex Sans Arabic', 'Plus Jakarta Sans', system-ui, sans-serif",
} as const;

export const textDirection = (text: string): 'ltr' | 'rtl' =>
  getBidiProps(text).dir === 'rtl' ? 'rtl' : 'ltr';

/** Dark letters get a light edge and the other way round, so they read on any photo. */
export const edgeOf = (color: string) => (color === '#111111' ? '#ffffff' : '#111111');

/** A smooth curve through the points of the pen: from middle to middle. */
export function linePath(points: number[]): string {
  const [x = 0, y = 0] = points;
  if (points.length < 4) return `M${x} ${y}l0.01 0`;
  let d = `M${x} ${y}`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const px = points[i]!;
    const py = points[i + 1]!;
    d += `Q${px} ${py} ${(px + points[i + 2]!) / 2} ${(py + points[i + 3]!) / 2}`;
  }
  return `${d}L${points[points.length - 2]} ${points[points.length - 1]}`;
}

/** The photo with its marks, as a new file in the photo's full size. */
export async function drawOnto(photo: { type: string; name: string }, url: string, marks: Mark[]): Promise<File> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const mark of marks) {
    if (mark.kind === 'line') {
      ctx.strokeStyle = mark.color;
      ctx.lineWidth = mark.width;
      ctx.stroke(new Path2D(linePath(mark.points)));
    } else {
      const dir = textDirection(mark.text);
      ctx.font = `600 ${mark.size}px ${FONTS[dir]}`;
      ctx.direction = dir;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.strokeStyle = edgeOf(mark.color);
      ctx.lineWidth = mark.size / 9;
      ctx.strokeText(mark.text, mark.x, mark.y + mark.size * 0.35);
      ctx.fillStyle = mark.color;
      ctx.fillText(mark.text, mark.x, mark.y + mark.size * 0.35);
    }
  }
  // A photo stays a photo; what has see-through parts keeps them
  const type = photo.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));
  if (!blob) throw new Error('Too large to draw on');
  const name = photo.name.replace(/\.[^.]*$/, '') + (type === 'image/jpeg' ? '.jpg' : '.png');
  return new File([blob], name, { type });
}
