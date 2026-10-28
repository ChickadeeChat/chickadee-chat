import { clampString } from './sanitize';

export const REPORT_FORMAT = 1;

const logBytes = 2 * 1024 * 1024;
const settingsBytes = 64 * 1024;
const totalBytes = 8 * 1024 * 1024;

// chars for text fields, bytes for sizes. The dump gets what the total leaves after the other parts and
// 64 KiB for the manifest and multipart framing, so a bundle with every part at its cap is never refused.
export const REPORT_LIMITS = {
  descriptionChars: 4000,
  contactChars: 200,
  logBytes,
  settingsBytes,
  dumpBytes: totalBytes - logBytes - settingsBytes - 64 * 1024,
  totalBytes,
} as const;

const MAX_META_LEN = 200;

export interface ReportDraft {
  description: string;
  contact: string;
  includeLogs: boolean;
  includeCrash: boolean;
}

/** `unseen`: the newest dump is newer than the last one the crash toast announced. */
export interface ReportStatus {
  crashAt: string | null;
  unseen: boolean;
}

export type ReportSendError = 'not-configured' | 'offline' | 'rate-limited' | 'too-large' | 'failed';

export interface ReportManifest {
  format: number;
  appVersion: string;
  electron: string;
  os: string;
  gpu: string;
  description: string;
  contact: string;
  hasLog: boolean;
  hasCrash: boolean;
  crashAt: string | null;
  createdAt: string;
}

function isoOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' && !Number.isNaN(Date.parse(value)) ? value : null;
}

/** Rebuilds a manifest from known fields only; null when it is not a usable one. */
export function parseReportManifest(value: unknown): ReportManifest | null {
  if (typeof value !== 'object' || value === null) return null;
  const m = value as Record<string, unknown>;
  if (m.format !== REPORT_FORMAT) return null;
  for (const key of ['appVersion', 'electron', 'os', 'gpu', 'description', 'contact']) {
    if (typeof m[key] !== 'string') return null;
  }
  if (typeof m.hasLog !== 'boolean' || typeof m.hasCrash !== 'boolean') return null;
  const description = (m.description as string).trim();
  const contact = (m.contact as string).trim();
  if (description === '' || description.length > REPORT_LIMITS.descriptionChars) return null;
  if (contact.length > REPORT_LIMITS.contactChars) return null;
  const createdAt = isoOrNull(m.createdAt);
  if (!createdAt) return null;
  if (m.crashAt !== null && isoOrNull(m.crashAt) === null) return null;
  return {
    format: REPORT_FORMAT,
    appVersion: clampString(m.appVersion, MAX_META_LEN),
    electron: clampString(m.electron, MAX_META_LEN),
    os: clampString(m.os, MAX_META_LEN),
    gpu: clampString(m.gpu, MAX_META_LEN),
    description,
    contact,
    hasLog: m.hasLog,
    hasCrash: m.hasCrash,
    crashAt: isoOrNull(m.crashAt),
    createdAt,
  };
}
