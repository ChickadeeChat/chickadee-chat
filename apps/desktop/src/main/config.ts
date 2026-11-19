import { dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { app } from 'electron';
import { parseEndpointList } from '@chickadee/shared';
import type { AppConfig } from '../ipc/channels';
import { BUILD_DEFAULTS } from './buildDefaults';

/** Never overwrites an existing var. Lets a packaged build be configured by dropping a `.env` beside the `.exe`. */
export function loadDotEnv(): void {
  // Packaged, only the exe's own folder (or a portable exe's launch dir, since it runs from a temp
  // extraction), never the working directory or a parent: a stray `.env` in either could redirect
  // signaling, TURN and where problem reports go. Dev walks up from cwd to the repo root. First file wins.
  const bases = (
    app.isPackaged ? [process.env.PORTABLE_EXECUTABLE_DIR, dirname(app.getPath('exe'))] : [process.cwd()]
  ).filter((d): d is string => Boolean(d));
  const levels = app.isPackaged ? 1 : 4;

  for (const base of bases) {
    let dir = base;
    for (let i = 0; i < levels; i++) {
      const candidate = join(dir, '.env');
      if (existsSync(candidate)) {
        for (const line of readFileSync(candidate, 'utf8').split(/\r?\n/)) {
          const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
          if (!match || line.trimStart().startsWith('#')) continue;
          const [, key, raw] = match;
          if (process.env[key] !== undefined) continue;
          const value = raw.replace(/^["']|["']$/g, '');
          process.env[key] = value;
        }
        return;
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
}

/** Main-only. Empty means problem reports are not configured; dev stays empty so test reports never reach the real inbox. */
export function reportUrl(): string {
  return process.env.CHICKADEE_REPORT_URL ?? (app.isPackaged ? BUILD_DEFAULTS.reportUrl : '');
}

/** Main-only. The same public R2 bucket as the update feed (config.test.ts pins that), in dev and packaged alike. */
export function voicePackUrl(): string {
  return process.env.CHICKADEE_VOICE_PACK_URL ?? BUILD_DEFAULTS.voicePackUrl;
}

/** Main-only. The community server list Create offers, in dev and packaged alike; empty hides Community. */
export function communityListUrl(): string {
  return process.env.CHICKADEE_COMMUNITY_LIST_URL ?? BUILD_DEFAULTS.communityListUrl;
}

/** Main-only. The feed electron-builder baked into app-update.yml; empty in dev or when the build has no `publish`. */
export function updateFeedUrl(): string {
  if (!app.isPackaged) return '';
  try {
    return /^url:\s*(\S+)\s*$/m.exec(readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8'))?.[1] ?? '';
  } catch {
    return '';
  }
}

/** '' for an empty or unparseable URL. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

export function stunUrls(): string[] {
  return process.env.CHICKADEE_STUN_URLS?.split(',').map((u) => u.trim()) ?? BUILD_DEFAULTS.stunUrls;
}

export function buildConfig(): AppConfig {
  // Packaged builds default to the hosted signaling server and its backup; dev
  // defaults to a local server (npm run dev). Either can be overridden via env / a .env file.
  const signalingUrl =
    process.env.CHICKADEE_SIGNALING_URL ??
    (app.isPackaged ? BUILD_DEFAULTS.signalingUrl : 'ws://localhost:8080');

  const iceServers: RTCIceServer[] = stunUrls().filter((u) => /^stuns?:/i.test(u)).map((urls) => ({ urls }));
  // No public TURN default (the old free relay is defunct and every doomed allocation cost each negotiation); self-hosted only.
  const turnUrl = process.env.CHICKADEE_TURN_URL;
  if (turnUrl) {
    iceServers.push({
      urls: turnUrl.split(',').map((u) => u.trim()).filter(Boolean),
      username: process.env.CHICKADEE_TURN_USERNAME,
      credential: process.env.CHICKADEE_TURN_CREDENTIAL,
    });
  }
  // NOTE: settings are intentionally NOT passed here; they ride the synchronous
  // `chickadee:get-settings` IPC instead, because the full settings object includes
  // the base64 avatar and argv has a hard length limit (~32 KB on Windows).
  return {
    signalingUrl,
    fallbackSignalingUrls: parseEndpointList(
      process.env.CHICKADEE_SIGNALING_URLS ??
        (app.isPackaged ? BUILD_DEFAULTS.fallbackSignalingUrls.join(',') : undefined),
    ),
    iceServers,
    appVersion: app.getVersion(),
    joinSecret: process.env.CHICKADEE_JOIN_SECRET ?? '',
    updateHost: hostOf(updateFeedUrl()),
    voicePackHost: hostOf(voicePackUrl()),
    reportHost: hostOf(reportUrl()),
    communityListHost: hostOf(communityListUrl()),
  };
}
