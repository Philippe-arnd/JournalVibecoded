// Reads a ZIP without loading it: a File stays on disk, and only the list of its files and the
// one being read are in memory. Nothing in the archive is trusted: sizes are checked before and
// while reading, and names are only ever looked up, never used as paths.
export class ArchiveError extends Error {}

const damaged = () => new ArchiveError('This file is damaged or incomplete. Export your journal again, or download the file again.');
const MAX32 = 0xffffffff;
const MAX_LIST_BYTES = 64 * 1024 * 1024;

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(bytes) {
  let c = MAX32;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ MAX32) >>> 0;
}

async function view(blob, start, end) {
  if (start < 0 || end > blob.size || start > end) throw damaged();
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

const u64 = (v, at) => {
  const n = Number(v.getBigUint64(at, true));
  if (!Number.isSafeInteger(n)) throw damaged();
  return n;
};

// Where the list of files is: the record at the very end of the archive, or its 64-bit version.
async function findList(blob) {
  const from = Math.max(0, blob.size - 65557);
  const tail = await view(blob, from, blob.size);
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) !== 0x06054b50) continue;
    if (i + 22 + tail.getUint16(i + 20, true) !== tail.byteLength) continue;
    const list = { count: tail.getUint16(i + 10, true), size: tail.getUint32(i + 12, true), offset: tail.getUint32(i + 16, true) };
    if (list.count !== 0xffff && list.size !== MAX32 && list.offset !== MAX32) return list;
    const locator = await view(blob, from + i - 20, from + i);
    if (locator.getUint32(0, true) !== 0x07064b50) return list;
    const at = u64(locator, 8);
    const end = await view(blob, at, at + 56);
    if (end.getUint32(0, true) !== 0x06064b50) throw damaged();
    return { count: u64(end, 32), size: u64(end, 40), offset: u64(end, 48) };
  }
  throw damaged();
}

/** Map of file name -> { method, crc, packed, size, offset }, folders left out. */
export async function openZip(blob) {
  const { count, size, offset } = await findList(blob);
  if (size > MAX_LIST_BYTES) throw damaged();
  const list = await view(blob, offset, offset + size);
  const files = new Map();
  let at = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > list.byteLength || list.getUint32(at, true) !== 0x02014b50) throw damaged();
    if (list.getUint16(at + 8, true) & 1) throw new ArchiveError('This archive is protected by a password. Unlock it first.');
    const nameLength = list.getUint16(at + 28, true);
    const extraLength = list.getUint16(at + 30, true);
    const next = at + 46 + nameLength + extraLength + list.getUint16(at + 32, true);
    if (next > list.byteLength) throw damaged();
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameLength));
    const file = {
      method: list.getUint16(at + 10, true),
      crc: list.getUint32(at + 16, true),
      packed: list.getUint32(at + 20, true),
      size: list.getUint32(at + 24, true),
      offset: list.getUint32(at + 42, true),
    };
    // 64-bit values, for the fields that overflowed, in this order.
    for (let e = at + 46 + nameLength, end = e + extraLength; e + 4 <= end; e += 4 + list.getUint16(e + 2, true)) {
      if (list.getUint16(e, true) !== 1) continue;
      let value = e + 4;
      for (const key of ['size', 'packed', 'offset']) {
        if (file[key] !== MAX32) continue;
        if (value + 8 > end) throw damaged();
        file[key] = u64(list, value);
        value += 8;
      }
    }
    if (!name.endsWith('/')) {
      if (files.has(name)) throw damaged();
      files.set(name, file);
    }
    at = next;
  }
  return files;
}

/** One file's bytes, checked against its declared size and checksum. */
export async function readZipFile(blob, file, maxSize) {
  if (file.size > maxSize) throw new ArchiveError('This archive holds a file that is too large to import.');
  const head = await view(blob, file.offset, file.offset + 30);
  if (head.getUint32(0, true) !== 0x04034b50) throw damaged();
  const start = file.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  if (start + file.packed > blob.size) throw damaged();
  const body = blob.slice(start, start + file.packed);

  const bytes = new Uint8Array(file.size);
  let length = 0;
  if (file.method === 0) {
    if (file.packed !== file.size) throw damaged();
    bytes.set(new Uint8Array(await body.arrayBuffer()));
    length = file.size;
  } else if (file.method === 8) {
    const reader = body.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // More than declared: stop there, whatever is left to unpack.
        if (length + value.length > file.size) throw damaged();
        bytes.set(value, length);
        length += value.length;
      }
    } catch {
      reader.cancel().catch(() => {});
      throw damaged();
    }
  } else {
    throw damaged();
  }
  if (length !== file.size || crc32(bytes) !== file.crc) throw damaged();
  return bytes;
}
