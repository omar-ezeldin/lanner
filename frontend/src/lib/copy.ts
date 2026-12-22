import { focusMessageBox } from '@/lib/focus';
import { useLannerStore } from '@/store/useLannerStore';

const say = (text: string) => useLannerStore.getState().showNotice(text);

export function copyText(text: string, done = 'Copied'): void {
  const wrote = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('No clipboard'));
  wrote.then(() => say(done)).catch(() => say('The browser didn’t allow copying'));
  focusMessageBox();
}

/** As PNG: the only picture every browser takes to the clipboard. */
export function copyPhoto(url: string): void {
  const png = async () => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    return new Promise<Blob>((ok, no) =>
      canvas.toBlob((blob) => (blob ? ok(blob) : no(new Error('Too large'))), 'image/png'),
    );
  };
  // Given as a promise: the browser asks for it within the click
  const wrote =
    typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write
      ? Promise.reject(new Error('No clipboard'))
      : navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
  wrote.then(() => say('Photo copied')).catch(() => say('The browser didn’t allow copying the photo'));
}

export function saveFile(url: string, name: string): void {
  void useLannerStore.getState().saveFile(url, name);
}

/** In the program the computer has for it, where Lanner can do that; saved otherwise. */
export function openFile(url: string, name: string): void {
  void useLannerStore.getState().openFile(url, name);
}
