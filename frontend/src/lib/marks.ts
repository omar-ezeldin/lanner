import { getBidiProps } from '@/lib/bidi';

export type Ends = [x1: number, y1: number, x2: number, y2: number];
export const LIGHT = 0.4;

/** What was drawn or written on a photo, in the photo's own pixels. */
export type Mark =
  /** `light`: a highlighter, what is under it can still be read. */
  | { id: number; kind: 'line'; color: string; width: number; points: number[]; light?: boolean }
  /** From where the pointer went down to where it was let go. */
  | { id: number; kind: 'arrow' | 'box'; color: string; width: number; ends: Ends }
  /** Large squares in place of what was there. */
  | { id: number; kind: 'hide'; ends: Ends }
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

export const boxOf = ([x1, y1, x2, y2]: Ends) => ({ x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) });

export function shapePath(kind: 'arrow' | 'box' | 'hide', ends: Ends, width: number): string {
  if (kind !== 'arrow') {
    const b = boxOf(ends);
    return `M${b.x} ${b.y}h${b.width}v${b.height}h${-b.width}Z`;
  }
  const [x1, y1, x2, y2] = ends;
  const long = Math.hypot(x2 - x1, y2 - y1);
  const head = Math.min(long * 0.6, width * 4.5);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const side = (by: number) => `${x2 - head * Math.cos(angle + by)} ${y2 - head * Math.sin(angle + by)}`;
  return `M${x1} ${y1}L${x2} ${y2}M${side(0.5)}L${x2} ${y2}L${side(-0.5)}`;
}

/** The photo in about forty squares: too few for a word or a face. Each is the mean of what it covers. */
export function inSquares(img: HTMLImageElement): HTMLCanvasElement {
  const { naturalWidth: w, naturalHeight: h } = img;
  const by = 40 / Math.max(w, h);
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(w * by));
  small.height = Math.max(1, Math.round(h * by));
  // In halves: in one step a browser only looks at a few of the pixels
  let from: CanvasImageSource = img;
  let [fw, fh] = [w, h];
  while (fw / 2 > small.width && fh / 2 > small.height) {
    const half = document.createElement('canvas');
    half.width = Math.ceil(fw / 2);
    half.height = Math.ceil(fh / 2);
    half.getContext('2d')!.drawImage(from, 0, 0, half.width, half.height);
    [from, fw, fh] = [half, half.width, half.height];
  }
  small.getContext('2d')!.drawImage(from, 0, 0, small.width, small.height);
  return small;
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
  const squares = marks.some((m) => m.kind === 'hide') ? inSquares(img) : null;
  for (const mark of marks) {
    if (mark.kind === 'line') {
      ctx.strokeStyle = mark.color;
      ctx.lineWidth = mark.width;
      ctx.globalAlpha = mark.light ? LIGHT : 1;
      ctx.stroke(new Path2D(linePath(mark.points)));
      ctx.globalAlpha = 1;
    } else if (mark.kind === 'hide') {
      ctx.save();
      ctx.clip(new Path2D(shapePath('hide', mark.ends, 0)));
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(squares!, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    } else if (mark.kind !== 'text') {
      ctx.strokeStyle = mark.color;
      ctx.lineWidth = mark.width;
      ctx.stroke(new Path2D(shapePath(mark.kind, mark.ends, mark.width)));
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
