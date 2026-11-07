import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('electron-builder.yml', () => {
  it('packages the Electron version the app is developed and tested on', () => {
    const yml = readFileSync(join(__dirname, '../electron-builder.yml'), 'utf8');
    const packaged = yml.match(/^electronVersion:\s*(\S+)\s*$/m)?.[1];
    const installed = (createRequire(__filename)('electron/package.json') as { version: string }).version;
    expect(packaged).toBe(installed);
  });
});
