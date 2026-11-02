import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPronouncer } from './pronouncer';

// The pack's g2p_en files, built by scripts/g2p-lab/pack.mjs; absent on CI.
const pack = new URL('../../../../../scripts/g2p-lab/.cache/voice-pack/', import.meta.url);
const present = existsSync(new URL('g2p_en.bin', pack)) && existsSync(new URL('g2p_en.json', pack));
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('g2p_en GRU', () => {
  it.skipIf(!present)('spells a word no dictionary has as the lab did', () => {
    const bytes = readFileSync(new URL('g2p_en.bin', pack));
    const p = createPronouncer({
      cmudict: fixture('cmudict-mini.dict'),
      weak: JSON.parse(fixture('weak.json')),
      joins: fixture('joins.txt'),
      homographs: fixture('homographs-mini.en'),
      g2pEn: {
        weights: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
        layout: JSON.parse(readFileSync(new URL('g2p_en.json', pack), 'utf8')),
      },
    });
    expect(p.wordToIpa('zorblax')).toBe('zˈɔːɹbəlks');
  });
});
