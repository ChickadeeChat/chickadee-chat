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
  peakConnections: number;
  lastConnections: number;
}

const zero = { joins: 0, roomJoins: 0, relinks: 0, rejectCapacity: 0, rejectPerIp: 0, rejectRateLimit: 0, rejectSecret: 0, rejectOutdated: 0, rejectIdentity: 0 };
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
    `rejected capacity=${s.rejectCapacity} perIp=${s.rejectPerIp} rateLimit=${s.rejectRateLimit} secret=${s.rejectSecret} outdated=${s.rejectOutdated} identity=${s.rejectIdentity} ` +
    `connections now=${s.lastConnections} peak=${s.peakConnections}`
  );
}

export function tickStats(): void {
  console.log(formatStats(stats));
  Object.assign(stats, zero, { peakConnections: stats.lastConnections });
}

/** Standalone entry only: the desktop app's embedded server must never print. */
export function startStatsLog(): void {
  setInterval(tickStats, HOUR_MS).unref();
}
