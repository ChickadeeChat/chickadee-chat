import { describe, expect, it } from 'vitest';
import { fileUrl, packStamp, packState, strayFiles, totalBytes } from './voicePackLogic';

const manifest = {
  files: [
    { name: 'a.bin', bytes: 10, sha256: 'aa' },
    { name: 'b.bin', bytes: 5, sha256: 'bb' },
  ],
};

describe('voice pack logic', () => {
  it('is ready only when every file is on disk at its exact size', () => {
    const stamp = packStamp(manifest);
    expect(packState(manifest, new Map([['a.bin', 10], ['b.bin', 5]]), stamp)).toBe('ready');
    expect(packState(manifest, new Map([['a.bin', 10]]), stamp)).toBe('missing');
    expect(packState(manifest, new Map([['a.bin', 10], ['b.bin', 4]]), stamp)).toBe('missing');
  });

  it('is missing when the sizes match but the pack was installed from another manifest', () => {
    const onDisk = new Map([['a.bin', 10], ['b.bin', 5]]);
    const retuned = { files: [manifest.files[0]!, { ...manifest.files[1]!, sha256: 'cc' }] };
    expect(packState(retuned, onDisk, packStamp(manifest))).toBe('missing');
    expect(packState(manifest, onDisk, '')).toBe('missing');
  });

  it('names files outside the manifest as strays', () => {
    expect(strayFiles(manifest, ['a.bin', 'old.onnx', 'b.bin.part'])).toEqual(['old.onnx', 'b.bin.part']);
  });

  it('addresses a file by its hash', () => {
    expect(fileUrl('https://x/voice', manifest.files[0])).toBe('https://x/voice/aa');
  });

  it('totals the manifest', () => {
    expect(totalBytes(manifest)).toBe(15);
  });
});
