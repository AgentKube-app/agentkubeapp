// "Download all (.zip)": a conversation's current files as one zip, made on the spot and downloaded, never saved (not to
// Files, not to the repository). Folders are kept: a file named app/src/App.jsx is that path in the zip. The words are the
// console's and the CLI's.

/** The console's Files button and the CLI's words. */
export const DOWNLOAD_ALL_ZIP = 'Download all (.zip)';
export const DOWNLOAD_ALL_ZIP_TITLE = 'Every file of this conversation in one zip, folders kept. Only downloaded; nothing is saved.';
/** The zip's file name for a conversation. */
export const conversationZipName = (id: string) => `${id.replace(/[^A-Za-z0-9_-]/g, '-') || 'conversation'}.zip`;

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array): number { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** A stored (uncompressed) zip of path → bytes, UTF-8 names, in the order given. */
export function storedZip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = []; const central: Uint8Array[] = []; let off = 0; let cdLen = 0;
  for (const f of files) {
    const n = enc.encode(f.name); const crc = crc32(f.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint32(14, crc, true); lh.setUint32(18, f.data.length, true); lh.setUint32(22, f.data.length, true); lh.setUint16(26, n.length, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint32(16, crc, true); ch.setUint32(20, f.data.length, true); ch.setUint32(24, f.data.length, true); ch.setUint16(28, n.length, true); ch.setUint32(42, off, true);
    parts.push(new Uint8Array(lh.buffer), n, f.data); central.push(new Uint8Array(ch.buffer), n);
    off += 30 + n.length + f.data.length; cdLen += 46 + n.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdLen, true); end.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let at = 0; for (const a of all) { out.set(a, at); at += a.length; }
  return out;
}
