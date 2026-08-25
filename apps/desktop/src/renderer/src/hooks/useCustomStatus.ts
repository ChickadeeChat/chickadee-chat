import { useCallback, useEffect, useState } from 'react';
import type { CustomStatus, PresenceStatus } from '@chickadee/shared';
import { store } from '../lib/settings';
import {
  isStatusExpired,
  pushRecentStatus,
  removeRecentStatus as dropRecentStatus,
  resolveCustomStatus,
} from '../lib/customStatus';

export interface CustomStatusState {
  /** The presence enum (Online / Idle / DND). */
  selfStatus: PresenceStatus;
  /** Set the presence enum; re-sends BOTH halves. */
  applyStatus: (status: PresenceStatus) => void;
  /** The custom status line, or null when none is set. */
  customStatus: CustomStatus | null;
  /** Local-only auto-clear deadline (epoch ms), or null for never. */
  customStatusExpiresAt: number | null;
  /** Previously used statuses, most recent first. Always empty while `rememberRecents` is off. */
  recentStatuses: CustomStatus[];
  /** Set (or clear, with null) the custom status; re-sends BOTH halves. */
  applyCustomStatus: (next: CustomStatus | null, expiresAt: number | null) => void;
  /** Drop one status from the recents list. */
  removeRecentStatus: (status: CustomStatus) => void;
  /** Whether new statuses are recorded into the recents list at all. */
  rememberRecents: boolean;
  /** Toggle recents; turning it off forgets the list that was already stored. */
  setRememberRecents: (on: boolean) => void;
}

/**
 * Owns BOTH halves of this client's presence — the enum and the custom status
 * line — because they ride one `status-state` message and must never be sent
 * apart (see protocol.ts). Keeping them in one hook is what makes that
 * structural rather than a convention App.tsx has to remember.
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
  const [selfStatus, setSelfStatus] = useState<PresenceStatus>(() => store.getStatus());
  const [customStatus, setCustomStatus] = useState<CustomStatus | null>(() =>
    resolveCustomStatus({ emoji: store.getCustomStatusEmoji(), text: store.getCustomStatusText() }),
  );
  const [customStatusExpiresAt, setCustomStatusExpiresAt] = useState<number | null>(() =>
    store.getCustomStatusExpiresAt(),
  );
  const [rememberRecents, setRememberRecentsState] = useState<boolean>(() =>
    store.getRememberRecentStatuses(),
  );
  const [recentStatuses, setRecentStatuses] = useState<CustomStatus[]>(() =>
    store.getRememberRecentStatuses() ? store.getRecentCustomStatuses() : [],
  );

  /**
   * The ONE place `status-state` is sent. Routing every caller through here is
   * what stops the dot and the custom status line from ever being sent apart.
   */
  const sendStatusState = useCallback(
    (status: PresenceStatus, custom: CustomStatus | null) => {
      if (connected) send({ type: 'status-state', status, customStatus: custom });
    },
    [connected, send],
  );

  const applyStatus = useCallback(
    (status: PresenceStatus) => {
      setSelfStatus(status);
      store.setStatus(status);
      sendStatusState(status, customStatus);
    },
    [sendStatusState, customStatus],
  );

  const applyCustomStatus = useCallback(
    (next: CustomStatus | null, expiresAt: number | null) => {
      setCustomStatus(next);
      setCustomStatusExpiresAt(expiresAt);
      store.setCustomStatusEmoji(next?.emoji ?? '');
      store.setCustomStatusText(next?.text ?? '');
      store.setCustomStatusExpiresAt(expiresAt);
      if (next && rememberRecents) {
        setRecentStatuses((prev) => {
          const updated = pushRecentStatus(prev, next);
          store.setRecentCustomStatuses(updated);
          return updated;
        });
      }
      sendStatusState(selfStatus, next);
    },
    [sendStatusState, selfStatus, rememberRecents],
  );

  const removeRecent = useCallback((status: CustomStatus) => {
    setRecentStatuses((prev) => {
      const updated = dropRecentStatus(prev, status);
      store.setRecentCustomStatuses(updated);
      return updated;
    });
  }, []);

  /**
   * Turning remembering OFF also forgets what was already stored — leaving a
   * stale list on disk (and one re-appearing the moment it's turned back on) is
   * exactly what someone switching this off is asking not to happen.
   */
  const setRememberRecents = useCallback((on: boolean) => {
    setRememberRecentsState(on);
    store.setRememberRecentStatuses(on);
    if (!on) {
      setRecentStatuses([]);
      store.setRecentCustomStatuses([]);
    }
  }, []);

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
    rememberRecents,
    setRememberRecents,
  };
}
