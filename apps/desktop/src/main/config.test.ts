import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ packaged: false, exe: '' }));

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return env.packaged;
    },
    getPath: () => env.exe,
  },
}));

import { loadDotEnv, voicePackUrl } from './config';

describe('voicePackUrl', () => {
  it('sits under the update feed host in electron-builder.yml', () => {
    const yml = readFileSync(join(__dirname, '../../electron-builder.yml'), 'utf8');
    const feed = yml.match(/^ {2}url:\s*(\S+)\s*$/m)?.[1];
    expect(voicePackUrl()).toBe(`${feed}/voice`);
  });
});

describe('loadDotEnv', () => {
  const KEY = 'CHICKADEE_DOTENV_PROBE';
  let root = '';
  let installDir = '';
  let launchDir = '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'chickadee-dotenv-'));
    installDir = join(root, 'Programs', 'chickadee-chat');
    launchDir = join(root, 'Projects', 'something-else');
    mkdirSync(installDir, { recursive: true });
    mkdirSync(launchDir, { recursive: true });
    env.exe = join(installDir, 'Chickadee Chat.exe');
    vi.spyOn(process, 'cwd').mockReturnValue(launchDir);
  });

  afterEach(() => {
    delete process.env[KEY];
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  // Wherever the app was launched from is not ours: a stray .env there could redirect signaling, TURN and problem reports.
  it('reads no .env from the working directory in a packaged app', () => {
    env.packaged = true;
    writeFileSync(join(launchDir, '.env'), `${KEY}=from-launch-dir\n`);

    loadDotEnv();

    expect(process.env[KEY]).toBeUndefined();
  });

  it('reads the .env beside the exe in a packaged app', () => {
    env.packaged = true;
    writeFileSync(join(installDir, '.env'), `${KEY}=from-install-dir\n`);
    writeFileSync(join(launchDir, '.env'), `${KEY}=from-launch-dir\n`);

    loadDotEnv();

    expect(process.env[KEY]).toBe('from-install-dir');
  });

  it('reads the working directory in development', () => {
    env.packaged = false;
    writeFileSync(join(launchDir, '.env'), `${KEY}=from-launch-dir\n`);

    loadDotEnv();

    expect(process.env[KEY]).toBe('from-launch-dir');
  });
});
