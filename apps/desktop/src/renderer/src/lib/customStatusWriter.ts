import { sanitizeCustomStatus, type CustomStatus } from '@chickadee/shared';
import { resolveExpiryTimestamp, type ExpiryChoice } from './customStatus';
import { readSetting, writeSettings } from './settings';

/**
 * Sets the custom status, sanitized; one that sanitizes to nothing clears. The
 * deadline is a preset resolved from now, or `'keep'` for the one the status
 * has, so editing a status never moves its countdown. Local-only, never sent.
 */
export function setCustomStatus(next: CustomStatus | null, expiry: ExpiryChoice | 'keep'): void {
  const safe = sanitizeCustomStatus(next);
  if (!safe) {
    clearCustomStatus();
    return;
  }
  writeSettings({
    customStatusEmoji: safe.emoji,
    customStatusText: safe.text,
    customStatusExpiresAt: expiry === 'keep' ? readSetting('customStatusExpiresAt') : resolveExpiryTimestamp(expiry, Date.now()),
  });
}

export function clearCustomStatus(): void {
  writeSettings({ customStatusEmoji: '', customStatusText: '', customStatusExpiresAt: null });
}
