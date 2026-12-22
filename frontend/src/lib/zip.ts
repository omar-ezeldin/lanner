/** The biggest thing taken out of a file from somebody else. */
const MOST = 6_000_000;
const DIRECTORY = 4_000_000;

/**
 * One part of a zip file by its name, or nothing. Reads the list at the end and
 * that part only, so a big file costs nothing.
 */
export async function zipPart(file: Blob, wanted: RegExp): Promise<Uint8Array | null> {
  const view = async (from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer());
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = await view(tailAt, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) return null;
  const size = tail.getUint32(end + 12, true);
  const at = tail.getUint32(end + 16, true);
  if (size > DIRECTORY || at + size > file.size) return null;
  const list = await view(at, at + size);
  for (let i = 0; i + 46 <= list.byteLength && list.getUint32(i, true) === 0x02014b50; ) {
    const nameLength = list.getUint16(i + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, i + 46, nameLength));
    if (wanted.test(name)) {
      const method = list.getUint16(i + 10, true);
      const packed = list.getUint32(i + 20, true);
      const local = list.getUint32(i + 42, true);
      if (packed > MOST || (method !== 0 && method !== 8)) return null;
      const head = await view(local, local + 30);
      const start = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      const part = file.slice(start, start + packed);
      return method === 0 ? new Uint8Array(await part.arrayBuffer()) : unpack(part);
    }
    i += 46 + nameLength + list.getUint16(i + 30, true) + list.getUint16(i + 32, true);
  }
  return null;
}

/** Stops when it gets bigger than it may, whatever the file says about itself. */
async function unpack(part: Blob): Promise<Uint8Array | null> {
  const reader = part.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const pieces: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MOST) {
      void reader.cancel();
      return null;
    }
    pieces.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}
