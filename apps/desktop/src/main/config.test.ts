import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {} }));

import { voicePackUrl } from './config';

describe('voicePackUrl', () => {
  it('sits under the update feed host in electron-builder.yml', () => {
    const yml = readFileSync(join(__dirname, '../../electron-builder.yml'), 'utf8');
    const feed = yml.match(/^ {2}url:\s*(\S+)\s*$/m)?.[1];
    expect(voicePackUrl()).toBe(`${feed}/voice`);
  });
});
