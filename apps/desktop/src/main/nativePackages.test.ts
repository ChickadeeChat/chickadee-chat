import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * The first-party native packages with no binary to load, as after an antivirus
 * quarantined one. Main imports all three at launch, so importing must succeed
 * and only using a package may fail.
 */

const require = createRequire(import.meta.url);
const restores: (() => void)[] = [];

afterEach(() => {
  for (const restore of restores.splice(0)) restore();
});

/** A fresh copy of the package whose node-gyp-build finds no binary, as node-gyp-build itself throws then. */
function loadWithoutBinary<T>(name: string): T {
  const entry = require.resolve(name);
  const gyp = createRequire(entry).resolve('node-gyp-build');
  require(gyp);
  const cached = require.cache[gyp]!;
  const real: unknown = cached.exports;
  cached.exports = () => {
    throw new Error('No native build was found');
  };
  delete require.cache[entry];
  restores.push(() => {
    cached.exports = real;
    delete require.cache[entry];
  });
  return require(entry) as T;
}

describe('a native package with no binary', () => {
  it('win-keyhook imports, and throws only when the hook starts', () => {
    const keyhook = loadWithoutBinary<typeof import('@chickadee/win-keyhook')>('@chickadee/win-keyhook');
    expect(() => keyhook.start(() => {})).toThrow('No native build');
  });

  it('win-tts imports, and rejects only when used', async () => {
    const tts = loadWithoutBinary<typeof import('@chickadee/win-tts')>('@chickadee/win-tts');
    await expect(tts.voices()).rejects.toThrow('No native build');
    await expect(tts.synthesize('hello', '', 1, 1)).rejects.toThrow('No native build');
  });

  it('process-loopback imports, and fails only when used', async () => {
    const loopback = loadWithoutBinary<typeof import('@chickadee/process-loopback')>('@chickadee/process-loopback');
    expect(() => loopback.resolvePidFromHwnd(1)).toThrow('No native build');
    expect(() => loopback.processNames()).toThrow('No native build');
    await expect(loopback.startCapture(1, true, () => {}, () => {})).rejects.toThrow('No native build');
    await expect(loopback.stopCapture()).rejects.toThrow('No native build');
  });
});
