import { defaultSettings, type IncomingFilesPolicy, type UploadLimitScope } from '@chickadee/shared';

export const UPLOAD_LIMIT_CHOICES_MBPS = [0, 2, 5, 10, 25, 50] as const;

const DEFAULT_UPLOAD_LIMIT_MBPS = defaultSettings().uploadLimitMbps;

/** The store does not validate on read, so an off-table value reads as the default. */
export function normalizeUploadLimitMbps(mbps: number): number {
  return (UPLOAD_LIMIT_CHOICES_MBPS as readonly number[]).includes(mbps) ? mbps : DEFAULT_UPLOAD_LIMIT_MBPS;
}

/** The upload cap in force right now, in bytes per second, or null for none. */
export function uploadBytesPerSec(mbps: number, scope: UploadLimitScope, inRoom: boolean): number | null {
  const limit = normalizeUploadLimitMbps(mbps);
  if (limit === 0 || (scope !== 'always' && !inRoom)) return null;
  return limit * 125_000;
}

/** An offer this refuses is declined without a prompt; anything unrecognized reads as `everyone`. */
export function declinesOffer(policy: IncomingFilesPolicy, trusted: boolean): boolean {
  return policy === 'nobody' || (policy === 'trusted' && !trusted);
}
