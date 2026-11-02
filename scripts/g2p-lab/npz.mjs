// Minimal .npz reader: the zip's central directory, then each entry as a v1/v2 .npy of little-endian float32.
import fs from 'node:fs';
import zlib from 'node:zlib';

export function readNpz(file) {
  const buf = fs.readFileSync(file);
  let eocd = buf.length - 22;
  while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0, count = buf.readUInt16LE(eocd + 10); i < count; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen).replace(/\.npy$/, '');
    p += 46 + nameLen + extra + comment;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    let d = buf.subarray(start, start + csize);
    if (method === 8) d = zlib.inflateRawSync(d);
    const hl = d[6] === 1 ? d.readUInt16LE(8) : d.readUInt32LE(8), hs = d[6] === 1 ? 10 : 12;
    const header = d.toString('latin1', hs, hs + hl);
    if (!header.includes("'<f4'")) throw new Error(`${name}: only float32 is supported, got ${header}`);
    const shape = header.match(/'shape': \(([^)]*)\)/)[1].split(',').filter((x) => x.trim()).map(Number);
    const body = d.subarray(hs + hl);
    out[name] = { shape, data: new Float32Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)) };
  }
  return out;
}
