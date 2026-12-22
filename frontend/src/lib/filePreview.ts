import { getBidiProps } from '@/lib/bidi';
import { formatBytes } from '@/lib/format';
import { zipPart } from '@/lib/zip';

/** A picture of a file's first page, so that it can be recognised before it is opened. */
export interface FilePreview {
  thumbUrl: string;
  width: number;
  height: number;
  pageCount?: number;
}

const WIDTH = 680;
/** An A4 page. Of a longer one only the top is drawn. */
const TALLEST = 1.42;
const PDF_MS = 10_000;
const TEXT_NAMES =
  /\.(txt|md|csv|tsv|log|json|ya?ml|toml|ini|xml|html?|css|scss|jsx?|tsx?|mjs|vue|svelte|py|c|h|cc|cpp|hpp|cs|java|kt|go|rs|rb|php|swift|lua|sql|sh|ps1|bat|tex|m|r|v|sv|vhdl?|ino)$/i;

const OFFICE_NAMES = /\.(docx|xlsx|pptx|docm|xlsm|pptm|dotx|potx|ppsx|odt|ods|odp|pages|numbers|key)$/i;

/** Nothing for a file without a picture: locked, broken, empty, or of a kind this can't draw. */
export async function filePreview(file: File): Promise<FilePreview | null> {
  try {
    const start = await file.slice(0, 1024).text();
    if (start.includes('%PDF-')) return await pdfPreview(file);
    if (start.startsWith('PK')) return OFFICE_NAMES.test(file.name) ? await officePreview(file) : null;
    if (file.type.startsWith('text/') || TEXT_NAMES.test(file.name)) return await textPreview(file);
  } catch {
    // The file goes out as a plain row
  }
  return null;
}

function paper(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  return [canvas, pen];
}

const asPicture = (canvas: HTMLCanvasElement, pageCount?: number): FilePreview => ({
  thumbUrl: canvas.toDataURL('image/jpeg', 0.82),
  width: canvas.width,
  height: canvas.height,
  pageCount,
});

/** Scanned pages need these; they come along only when a page asks for one. */
const decoders = import.meta.glob<string>('/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm', {
  query: '?url',
  import: 'default',
  eager: true,
});

class Decoders {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = Object.entries(decoders).find(([path]) => path.endsWith(`/${filename}`))?.[1];
    if (!url) throw new Error(`No ${filename}`);
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
}

/**
 * Drawn on a canvas in this browser. The library is loaded with the first PDF. Nothing
 * in the file can run: its scripts need a part of the library that isn't here.
 */
async function pdfPreview(file: File): Promise<FilePreview | null> {
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWorkerFetch: false,
    BinaryDataFactory: Decoders,
    maxImageSize: 40_000_000,
    verbosity: 0,
  });
  let limit = 0;
  const draw = async () => {
    const book = await task.promise;
    const page = await book.getPage(1);
    const real = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: WIDTH / real.width });
    const [canvas, pen] = paper(WIDTH, Math.min(viewport.height, WIDTH * TALLEST));
    await page.render({ canvas, canvasContext: pen, viewport }).promise;
    return asPicture(canvas, book.numPages);
  };
  try {
    return await Promise.race([
      draw(),
      new Promise<null>((give) => {
        limit = window.setTimeout(() => give(null), PDF_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(limit);
    void task.destroy();
  }
}

/**
 * The picture of the first page that the program which wrote the file put into it.
 * Many leave it out (Word and Excel on Windows do, unless told otherwise), and drawing the
 * page here instead would come out wrong, so then there is none.
 */
async function officePreview(file: File): Promise<FilePreview | null> {
  const picture = await zipPart(file, /^(docProps\/thumbnail\.(jpe?g|png)|Thumbnails\/thumbnail\.png|preview\.jpg)$/i);
  if (!picture) return null;
  const image = await createImageBitmap(new Blob([picture as BlobPart]));
  try {
    // Too small to recognise anything
    if (image.width < 120 || image.height < 90) return null;
    const scale = Math.min(1, WIDTH / image.width);
    const [canvas, pen] = paper(image.width * scale, Math.min(image.height * scale, image.width * scale * TALLEST));
    pen.drawImage(image, 0, 0, image.width * scale, image.height * scale);
    return asPicture(canvas);
  } finally {
    image.close();
  }
}

/** The first lines, as they stand in the file. */
async function textPreview(file: File): Promise<FilePreview | null> {
  const text = await file.slice(0, 6000).text();
  // Not text, whatever it calls itself
  if (!text.trim() || text.includes('\0')) return null;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, 20);
  const [canvas, pen] = paper(WIDTH, 460);
  pen.fillStyle = '#26312c';
  pen.font = '21px ui-monospace, "Cascadia Mono", Consolas, Menlo, "DejaVu Sans Mono", "IBM Plex Sans Arabic", monospace';
  pen.textBaseline = 'top';
  const prose = /\.(txt|md|csv|tsv|log)$/i.test(file.name);
  lines.forEach((line, i) => {
    // Code reads left to right, whatever is written in it
    const rtl = prose && getBidiProps(line).dir === 'rtl';
    pen.direction = rtl ? 'rtl' : 'ltr';
    pen.textAlign = rtl ? 'right' : 'left';
    pen.fillText(line.replace(/\t/g, '    ').slice(0, 90), rtl ? WIDTH - 32 : 32, 28 + i * 31);
  });
  return asPicture(canvas);
}

/** "PDF, 3 pages, 94 KB" */
export function fileFacts(name: string | undefined, sizeBytes: number, pageCount?: number): string {
  const ending = /\.([a-z0-9]{1,5})$/i.exec(name ?? '')?.[1]?.toUpperCase();
  const pages = pageCount ? `${pageCount} ${pageCount === 1 ? 'page' : 'pages'}` : undefined;
  return [ending, pages, formatBytes(sizeBytes)].filter(Boolean).join(', ');
}
