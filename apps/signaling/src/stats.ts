const HOUR_MS = 3_600_000;

export interface StatsSnapshot {
  joins: number;
  roomJoins: number;
  relinks: number;
  rejectCapacity: number;
  rejectPerIp: number;
  rejectRateLimit: number;
  rejectSecret: number;
  rejectOutdated: number;
  rejectIdentity: number;
  rejectNotHosted: number;
  rejectSpaceFull: number;
  rejectConnRate: number;
  peakConnections: number;
  lastConnections: number;
}

const zero = { joins: 0, roomJoins: 0, relinks: 0, rejectCapacity: 0, rejectPerIp: 0, rejectRateLimit: 0, rejectSecret: 0, rejectOutdated: 0, rejectIdentity: 0, rejectNotHosted: 0, rejectSpaceFull: 0, rejectConnRate: 0 };
const stats: StatsSnapshot = { ...zero, peakConnections: 0, lastConnections: 0 };

export function countStat(key: keyof typeof zero): void {
  stats[key]++;
}

export function observeConnections(n: number): void {
  stats.lastConnections = n;
  if (n > stats.peakConnections) stats.peakConnections = n;
}

export function formatStats(s: StatsSnapshot): string {
  return (
    `[stats] 1h joins=${s.joins} roomJoins=${s.roomJoins} relinks=${s.relinks} ` +
    `rejected capacity=${s.rejectCapacity} perIp=${s.rejectPerIp} rateLimit=${s.rejectRateLimit} secret=${s.rejectSecret} outdated=${s.rejectOutdated} identity=${s.rejectIdentity} notHosted=${s.rejectNotHosted} spaceFull=${s.rejectSpaceFull} connRate=${s.rejectConnRate} ` +
    `connections now=${s.lastConnections} peak=${s.peakConnections}`
  );
}

export function tickStats(): void {
  console.log(formatStats(stats));
  Object.assign(stats, zero, { peakConnections: stats.lastConnections });
}

/**
 * Every server prints it, the in-app one too, because refusals are counted here and never logged one by one: a line per
 * refusal let one address replace the app's 2 MB log in under a second. Returns the stop.
 */
export function startStatsLog(): () => void {
  const timer = setInterval(tickStats, HOUR_MS);
  timer.unref();
  return () => clearInterval(timer);
}
