/**
 * Every address a packaged build reaches by default. A fork edits this file and `publish.url` in
 * electron-builder.yml (the update feed, which scripts/r2.mjs parses); '' or [] turns that feature off.
 * Env vars (CHICKADEE_*) override each at run time.
 */
export const BUILD_DEFAULTS: {
  signalingUrl: string;
  fallbackSignalingUrls: string[];
  communityListUrl: string;
  stunUrls: string[];
  voicePackUrl: string;
  reportUrl: string;
} = {
  signalingUrl: 'wss://p01--signaling--mhnjql8bwzmb.code.run',
  fallbackSignalingUrls: ['wss://chickadee-signaling.onrender.com'],
  communityListUrl: 'https://raw.githubusercontent.com/ChickadeeChat/chickadee-community-servers/main/servers.json',
  // Two independent anycast providers so one outage cannot sink gathering; the :443 one only helps
  // networks that block arbitrary UDP during gathering. Keep it short (each adds binding chatter)
  // and re-verify reachability: public STUN disappears without notice.
  stunUrls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478', 'stun:stun.nextcloud.com:443'],
  voicePackUrl: 'https://pub-58673297dc7149ee80049f93159ae0eb.r2.dev/voice',
  reportUrl: 'https://chickadee-report-worker.chickadee-chat.workers.dev',
};
