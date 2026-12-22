import type { PDFDocumentLoadingTask } from 'pdfjs-dist';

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
 * The library is loaded with the first PDF. Nothing in the file can run: its scripts need a part of the library
 * that isn't here. End it with `destroy()`, which also frees the worker.
 */
export async function loadPdf(data: Uint8Array): Promise<PDFDocumentLoadingTask> {
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({
    data,
    useWorkerFetch: false,
    BinaryDataFactory: Decoders,
    maxImageSize: 40_000_000,
    verbosity: 0,
  });
  // Who asked hears about it too, but maybe a moment later
  task.promise.catch(() => {});
  return task;
}

/** The file of a message, for reading it here. */
export async function fetchPdf(url: string): Promise<PDFDocumentLoadingTask> {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error('gone');
  return loadPdf(new Uint8Array(await answer.arrayBuffer()));
}

export const isPdf = (name?: string, mimeType?: string) => mimeType === 'application/pdf' || /\.pdf$/i.test(name ?? '');
