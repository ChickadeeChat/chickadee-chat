import { defaultSettings, type IncomingFilesPolicy, type TransferLimitScope } from '@chickadee/shared';

export const LIMIT_CHOICES_MBPS = {
  upload: [0, 2, 5, 10, 25, 50],
  // Download lines are usually several times faster than upload lines.
  download: [0, 5, 10, 25, 50, 100],
} as const;

export type LimitDirection = keyof typeof LIMIT_CHOICES_MBPS;

const DEFAULTS = defaultSettings();
const DEFAULT_LIMIT_MBPS: Record<LimitDirection, number> = {
  upload: DEFAULTS.uploadLimitMbps,
  download: DEFAULTS.downloadLimitMbps,
};

/** The store does not validate on read, so an off-table value reads as the default. */
export function normalizeLimitMbps(direction: LimitDirection, mbps: number): number {
  return (LIMIT_CHOICES_MBPS[direction] as readonly number[]).includes(mbps) ? mbps : DEFAULT_LIMIT_MBPS[direction];
}

/** A limit in force right now, in bytes per second, or null for none. */
export function limitBytesPerSec(
  direction: LimitDirection,
  mbps: number,
  scope: TransferLimitScope,
  inRoom: boolean,
): number | null {
  const limit = normalizeLimitMbps(direction, mbps);
  if (limit === 0 || (scope !== 'always' && !inRoom)) return null;
  return limit * 125_000;
}

/** Prompts one sender may have waiting; a flood would bury the menu that kicks them, so the rest are declined. */
export const MAX_QUEUED_OFFERS_PER_SENDER = 3;

/** An offer this refuses is declined without a prompt; anything unrecognized reads as `everyone`. */
export function declinesOffer(policy: IncomingFilesPolicy, trusted: boolean): boolean {
  return policy === 'nobody' || (policy === 'trusted' && !trusted);
}
