import { useCallback, useEffect, useMemo } from 'react';
import type { CustomStatus, PresenceStatus } from '@chickadee/shared';
import { writeSetting, writeSettings } from '../lib/settings';
import {
  isStatusExpired,
  pushRecentStatus,
  removeRecentStatus as dropRecentStatus,
  resolveCustomStatus,
  resolveRecentStatuses,
} from '../lib/customStatus';
import { useSetting } from './useSetting';

export interface CustomStatusState {
  selfStatus: PresenceStatus;
  applyStatus: (status: PresenceStatus) => void;
  customStatus: CustomStatus | null;
  /** Local-only auto-clear deadline (epoch ms), or null for never. */
  customStatusExpiresAt: number | null;
  /** Previously used statuses, most recent first. Always empty while remembering is off. */
  recentStatuses: CustomStatus[];
  /** Set (or clear, with null) the custom status. */
  applyCustomStatus: (next: CustomStatus | null, expiresAt: number | null) => void;
  removeRecentStatus: (status: CustomStatus) => void;
}

/**
 * Owns BOTH halves of this client's presence — the enum and the custom status
 * line — because they ride one `status-state` message and must never be sent
 * apart (see protocol.ts). Keeping them in one hook is what makes that
 * structural rather than a convention App.tsx has to remember.
 *
 * Every half is read from the settings store and announced from it, so whoever
 * writes it reaches the room: the pickers, auto-idle, the expiry below, Reset
 * and Import.
 *
 * `send` is the raw signaling sender; the hook no-ops it when disconnected via
 * `connected`, matching how the other announce paths behave. `windowFocused` is
 * an input purely so the expiry check can re-run on focus gain — see below.
 */
export function useCustomStatus(
  send: (message: { type: 'status-state'; status: PresenceStatus; customStatus: CustomStatus | null }) => void,
  connected: boolean,
  windowFocused: boolean,
): CustomStatusState {
  const [selfStatus, applyStatus] = useSetting('status');
  const [emoji] = useSetting('customStatusEmoji');
  const [text] = useSetting('customStatusText');
  const [customStatusExpiresAt] = useSetting('customStatusExpiresAt');
  const [rememberRecents] = useSetting('rememberRecentStatuses');
  const [storedRecents] = useSetting('recentCustomStatuses');
  // Memoised on its halves: the announce below keys on its identity, and App
  // re-renders on every speaking edge.
  const customStatus = useMemo(() => resolveCustomStatus({ emoji, text }), [emoji, text]);
  const recentStatuses = useMemo(
    () => (rememberRecents ? resolveRecentStatuses(storedRecents) : []),
    [rememberRecents, storedRecents],
  );

  /**
   * The ONE place `status-state` is sent. Keyed on the stored values rather than
   * sent by each writer, so a change goes out once however it was made, and a
   * reconnect re-announces.
   */
  useEffect(() => {
    if (connected) send({ type: 'status-state', status: selfStatus, customStatus });
  }, [connected, send, selfStatus, customStatus]);

  const applyCustomStatus = useCallback(
    (next: CustomStatus | null, expiresAt: number | null) => {
      writeSettings({
        customStatusEmoji: next?.emoji ?? '',
        customStatusText: next?.text ?? '',
        customStatusExpiresAt: expiresAt,
        ...(next && rememberRecents ? { recentCustomStatuses: pushRecentStatus(recentStatuses, next) } : {}),
      });
    },
    [rememberRecents, recentStatuses],
  );

  const removeRecent = useCallback(
    (status: CustomStatus) => writeSetting('recentCustomStatuses', dropRecentStatus(recentStatuses, status)),
    [recentStatuses],
  );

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
  }, [customStatusExpiresAt, customStatus, applyCustomStatus, windowFocused]);

  return {
    selfStatus,
    applyStatus,
    customStatus,
    customStatusExpiresAt,
    recentStatuses,
    applyCustomStatus,
    removeRecentStatus: removeRecent,
  };
}
