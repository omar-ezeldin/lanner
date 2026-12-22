/**
 * What may be opened with one press; everything else can only be saved, because it may
 * start a program. The app checks it again with the same list (desktop/handover).
 */
const OPENS = new Set(
  `pdf txt csv md rtf log
  doc docx xls xlsx ppt pptx odt ods odp epub
  jpg jpeg png gif webp bmp tif tiff heic avif
  mp3 m4a aac ogg opus oga wav flac amr
  mp4 m4v mov webm mkv avi 3gp
  zip rar 7z tar gz
  ttf otf dwg dxf step stp stl sldprt sldasm slddrw`.split(/\s+/),
);

export function canOpen(name: string | undefined, mimeType: string | undefined): boolean {
  if (!name) return /^(image|video|audio)\/|^application\/pdf/.test(mimeType ?? '');
  // Unseen letters can turn a name round
  const ext = /\.([^.]+)$/.exec(name.replace(/[\p{Cf}\p{Cc}]/gu, '').replace(/[. ]+$/, ''))?.[1];
  return ext !== undefined && OPENS.has(ext.toLowerCase());
}
