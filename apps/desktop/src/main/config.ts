import { dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { app } from 'electron';
import { STUN_SERVERS, parseEndpointList } from '@chickadee/shared';
import type { AppConfig } from '../ipc/channels';

/** Never overwrites an existing var. Lets a packaged build be configured by dropping a `.env` beside the `.exe`. */
export function loadDotEnv(): void {
  // Packaged, only the exe's own folder (or a portable exe's launch dir, since it runs from a temp
  // extraction): the working directory is wherever it was launched from, and a stray `.env` there
  // could redirect signaling, TURN and where problem reports go. Dev reads cwd. First file wins.
  const bases = (
    app.isPackaged ? [process.env.PORTABLE_EXECUTABLE_DIR, dirname(app.getPath('exe'))] : [process.cwd()]
  ).filter((d): d is string => Boolean(d));

  for (const base of bases) {
    let dir = base;
    for (let i = 0; i < 4; i++) {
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
  return (
    process.env.CHICKADEE_REPORT_URL ??
    (app.isPackaged ? 'https://chickadee-report-worker.chickadee-chat.workers.dev' : '')
  );
}

/** Main-only. The same public R2 bucket as the update feed (config.test.ts pins that), in dev and packaged alike. */
export function voicePackUrl(): string {
  return process.env.CHICKADEE_VOICE_PACK_URL ?? 'https://pub-58673297dc7149ee80049f93159ae0eb.r2.dev/voice';
}

export function buildConfig(): AppConfig {
  // Packaged builds default to the hosted signaling server and its backup; dev
  // defaults to a local server (npm run dev). Either can be overridden via env / a .env file.
  const signalingUrl =
    process.env.CHICKADEE_SIGNALING_URL ??
    process.env.VITE_SIGNALING_URL ??
    (app.isPackaged ? 'wss://p01--signaling--mhnjql8bwzmb.code.run' : 'ws://localhost:8080');

  // STUN-only by default (pure P2P); a self-hosted TURN is opt-in via env.
  const iceServers: RTCIceServer[] = [...STUN_SERVERS];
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
        (app.isPackaged ? 'wss://chickadee-signaling.onrender.com' : undefined),
    ),
    iceServers,
    appVersion: app.getVersion(),
    joinSecret: process.env.CHICKADEE_JOIN_SECRET ?? '',
  };
}
