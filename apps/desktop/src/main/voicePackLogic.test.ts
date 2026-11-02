import { describe, expect, it } from 'vitest';
import { fileUrl, packState, strayFiles, totalBytes } from './voicePackLogic';

const manifest = {
  files: [
    { name: 'a.bin', bytes: 10, sha256: 'aa' },
    { name: 'b.bin', bytes: 5, sha256: 'bb' },
  ],
};

describe('voice pack logic', () => {
  it('is ready only when every file is on disk at its exact size', () => {
    expect(packState(manifest, new Map([['a.bin', 10], ['b.bin', 5]]))).toBe('ready');
    expect(packState(manifest, new Map([['a.bin', 10]]))).toBe('missing');
    expect(packState(manifest, new Map([['a.bin', 10], ['b.bin', 4]]))).toBe('missing');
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
