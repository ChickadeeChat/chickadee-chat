import { useEffect, useMemo } from 'react';
import { sanitizeCustomStatus, type CustomStatus, type PresenceStatus } from '@chickadee/shared';
import { readSetting, writeSetting, writeSettings } from '../lib/settings';
import type { SetMirror } from '../lib/localPeer';
import {
  isStatusExpired,
  pushRecentStatus,
  removeRecentStatus as dropRecentStatus,
  resolveRecentStatuses,
} from '../lib/customStatus';
import { useSetting } from './useSetting';

export interface CustomStatusState {
  selfStatus: PresenceStatus;
  applyStatus: (status: PresenceStatus) => void;
  customStatus: CustomStatus | null;
}

/** The recents as stored, or none while remembering is off. */
function storedRecents(): CustomStatus[] {
  return readSetting('rememberRecentStatuses') ? resolveRecentStatuses(readSetting('recentCustomStatuses')) : [];
}

/** Set (or clear, with null) the custom status. The deadline is local-only, never sent. */
export function applyCustomStatus(next: CustomStatus | null, expiresAt: number | null): void {
  writeSettings({
    customStatusEmoji: next?.emoji ?? '',
    customStatusText: next?.text ?? '',
    customStatusExpiresAt: expiresAt,
    ...(next && readSetting('rememberRecentStatuses') ? { recentCustomStatuses: pushRecentStatus(storedRecents(), next) } : {}),
  });
}

export function removeRecentStatus(status: CustomStatus): void {
  writeSetting('recentCustomStatuses', dropRecentStatus(storedRecents(), status));
}

/** This client's custom status, its local deadline and the recents, for render. */
export function useOwnCustomStatus(): {
  customStatus: CustomStatus | null;
  /** Local-only auto-clear deadline (epoch ms), or null for never. */
  customStatusExpiresAt: number | null;
  /** Previously used statuses, most recent first. Always empty while remembering is off. */
  recentStatuses: CustomStatus[];
} {
  const [emoji] = useSetting('customStatusEmoji');
  const [text] = useSetting('customStatusText');
  const [customStatusExpiresAt] = useSetting('customStatusExpiresAt');
  const [rememberRecents] = useSetting('rememberRecentStatuses');
  const [stored] = useSetting('recentCustomStatuses');
  // Memoised on its halves: the mirror effect below keys on its identity.
  const customStatus = useMemo(() => sanitizeCustomStatus({ emoji, text }), [emoji, text]);
  const recentStatuses = useMemo(() => (rememberRecents ? resolveRecentStatuses(stored) : []), [rememberRecents, stored]);
  return { customStatus, customStatusExpiresAt, recentStatuses };
}

/**
 * Owns BOTH halves of this client's presence — the enum and the custom status
 * line — because they ride one `status-state` message and must never be sent
 * apart (see protocol.ts). Keeping them in one hook is what makes that
 * structural rather than a convention App.tsx has to remember.
 *
 * Every half is read from the settings store and set on the Local Peer from it,
 * so whoever writes it reaches the room: the pickers, auto-away, the expiry
 * below, Reset and Import.
 *
 * `windowFocused` is an input purely so the expiry check can re-run on focus
 * gain; see below.
 */
export function useCustomStatus(setMirror: SetMirror, windowFocused: boolean): CustomStatusState {
  const [selfStatus, applyStatus] = useSetting('status');
  const { customStatus, customStatusExpiresAt } = useOwnCustomStatus();

  /**
   * The ONE place `status-state` is set. Keyed on the stored values rather than
   * set by each writer, so a change goes out once however it was made, and
   * every join carries it as it is then.
   */
  useEffect(() => {
    setMirror('status-state', { status: selfStatus, customStatus });
  }, [setMirror, selfStatus, customStatus]);

  /**
   * Auto-clear an expired custom status. Purely local — the deadline never goes
   * on the wire, so this client is the only one that can act on it.
   *
   * Re-checked on window-focus gain as well as on a timer: `setTimeout` does not
   * survive an OS sleep, so a "Today" deadline set before the laptop sleeps
   * would otherwise fire hours late (or, past its ~24-day ceiling, not at all).
   */
  useEffect(() => {
    if (customStatusExpiresAt === null || !customStatus) return;
    if (isStatusExpired(customStatusExpiresAt, Date.now())) {
      applyCustomStatus(null, null);
      return;
    }
    const timer = setTimeout(() => applyCustomStatus(null, null), customStatusExpiresAt - Date.now());
    return () => clearTimeout(timer);
  }, [customStatusExpiresAt, customStatus, windowFocused]);

  return { selfStatus, applyStatus, customStatus };
}
