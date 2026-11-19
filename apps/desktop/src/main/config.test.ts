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
    getVersion: () => '0.0.0',
  },
}));

import { buildConfig, communityListUrl, loadDotEnv, stunUrls, reportUrl, updateFeedUrl, voicePackUrl } from './config';

const ENV_KEYS = [
  'CHICKADEE_SIGNALING_URL',
  'CHICKADEE_SIGNALING_URLS',
  'CHICKADEE_STUN_URLS',
  'CHICKADEE_TURN_URL',
  'CHICKADEE_TURN_USERNAME',
  'CHICKADEE_TURN_CREDENTIAL',
  'CHICKADEE_VOICE_PACK_URL',
  'CHICKADEE_REPORT_URL',
  'CHICKADEE_COMMUNITY_LIST_URL',
];

describe('build defaults', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('packaged: the official addresses', () => {
    env.packaged = true;
    const config = buildConfig();
    expect(config.signalingUrl).toBe('wss://p01--signaling--mhnjql8bwzmb.code.run');
    expect(config.fallbackSignalingUrls).toEqual(['wss://chickadee-signaling.onrender.com']);
    expect(config.iceServers).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.nextcloud.com:443' },
    ]);
    expect(reportUrl()).toBe('https://chickadee-report-worker.chickadee-chat.workers.dev');
    expect(voicePackUrl()).toBe('https://pub-58673297dc7149ee80049f93159ae0eb.r2.dev/voice');
    expect(communityListUrl()).toBe('https://raw.githubusercontent.com/ChickadeeChat/chickadee-community-servers/main/servers.json');
    expect(config.communityListHost).toBe('raw.githubusercontent.com');
  });

  it('dev: local signaling, no fallbacks, no report URL', () => {
    env.packaged = false;
    const config = buildConfig();
    expect(config.signalingUrl).toBe('ws://localhost:8080');
    expect(config.fallbackSignalingUrls).toEqual([]);
    expect(reportUrl()).toBe('');
  });

  it('CHICKADEE_STUN_URLS replaces the list, keeping only stun: and stuns: entries', () => {
    process.env.CHICKADEE_STUN_URLS = ' stun:a.example:3478, turn:b.example , STUNS:c.example:5349,junk';
    expect(buildConfig().iceServers).toEqual([{ urls: 'stun:a.example:3478' }, { urls: 'STUNS:c.example:5349' }]);
  });

  it('stunUrls is the env list trimmed, else the build default', () => {
    expect(stunUrls()).toEqual(['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478', 'stun:stun.nextcloud.com:443']);
    process.env.CHICKADEE_STUN_URLS = ' stun:a.example:3478, stun:b.example ';
    expect(stunUrls()).toEqual(['stun:a.example:3478', 'stun:b.example']);
  });

  it('an empty CHICKADEE_STUN_URLS means no STUN, and TURN still follows', () => {
    process.env.CHICKADEE_STUN_URLS = '';
    expect(buildConfig().iceServers).toEqual([]);
    process.env.CHICKADEE_TURN_URL = 'turn:t.example:3478';
    process.env.CHICKADEE_TURN_USERNAME = 'u';
    process.env.CHICKADEE_TURN_CREDENTIAL = 'p';
    expect(buildConfig().iceServers).toEqual([{ urls: ['turn:t.example:3478'], username: 'u', credential: 'p' }]);
  });
});

describe('feature hosts', () => {
  const saved: Record<string, string | undefined> = {};
  let resources = '';

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    resources = mkdtempSync(join(tmpdir(), 'chickadee-resources-'));
    vi.stubGlobal('process', Object.assign(Object.create(process), { resourcesPath: resources }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(resources, { recursive: true, force: true });
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('are the official hosts by default', () => {
    env.packaged = true;
    writeFileSync(join(resources, 'app-update.yml'), 'provider: generic\nurl: https://updates.example.com/feed\nupdaterCacheDirName: x\n');
    const config = buildConfig();
    expect(config.voicePackHost).toBe('pub-58673297dc7149ee80049f93159ae0eb.r2.dev');
    expect(config.reportHost).toBe('chickadee-report-worker.chickadee-chat.workers.dev');
    expect(config.updateHost).toBe('updates.example.com');
  });

  it('are empty when the voice pack and report URLs are set empty', () => {
    env.packaged = true;
    process.env.CHICKADEE_VOICE_PACK_URL = '';
    process.env.CHICKADEE_REPORT_URL = '';
    const config = buildConfig();
    expect(config.voicePackHost).toBe('');
    expect(config.reportHost).toBe('');
    expect(config.updateHost).toBe('');
  });

  it('updateFeedUrl is empty unpackaged, and reads the url line when packaged', () => {
    writeFileSync(join(resources, 'app-update.yml'), 'provider: generic\nurl: https://updates.example.com/feed\n');
    env.packaged = false;
    expect(updateFeedUrl()).toBe('');
    env.packaged = true;
    expect(updateFeedUrl()).toBe('https://updates.example.com/feed');
    rmSync(join(resources, 'app-update.yml'));
    expect(updateFeedUrl()).toBe('');
  });
});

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

  it('reads no .env from a folder above the exe in a packaged app', () => {
    env.packaged = true;
    writeFileSync(join(root, 'Programs', '.env'), `${KEY}=from-parent\n`);

    loadDotEnv();

    expect(process.env[KEY]).toBeUndefined();
  });

  it('reads the working directory in development', () => {
    env.packaged = false;
    writeFileSync(join(launchDir, '.env'), `${KEY}=from-launch-dir\n`);

    loadDotEnv();

    expect(process.env[KEY]).toBe('from-launch-dir');
  });
});
