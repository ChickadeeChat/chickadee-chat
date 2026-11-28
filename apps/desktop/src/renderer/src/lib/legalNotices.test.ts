import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEGAL_NOTICES } from './legalNotices';

describe('LEGAL_NOTICES', () => {
  it('links the LAME source archive for the wasm-media-encoders version we ship', () => {
    const pin = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')).devDependencies['wasm-media-encoders'];
    const lame = LEGAL_NOTICES.find((n) => n.name === 'LAME');
    expect(lame?.sourceUrl).toMatch(new RegExp(`/assets/wasm-media-encoders-${pin.replace(/\./g, '\\.')}\\.tar\\.gz$`));
  });
});
