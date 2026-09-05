import { useEffect, useRef } from 'react';
import type { PresenceStatus } from '@chickadee/shared';

import { decideIdleStatus } from '../lib/autoIdle';
import { useSetting } from './useSetting';

/**
 * Main detects (powerMonitor, pushed on transitions only); this decides. Main
 * never writes `status` itself — `applyStatus` is the single writer and the one
 * `status-state` send site, and a second writer would break that invariant.
 */
export function useAutoIdle(status: PresenceStatus, applyStatus: (s: PresenceStatus) => void): void {
  const [autoIdleMinutes] = useSetting('autoIdleMinutes');
  const autoSetRef = useRef(false);
  const statusRef = useRef(status);
  statusRef.current = status;
  const applyRef = useRef(applyStatus);
  applyRef.current = applyStatus;

  // A manual change to anything but Idle ends any auto-idle episode, so a later
  // return to activity can't "restore" a status the user has since chosen.
  useEffect(() => {
    if (status !== 'idle') autoSetRef.current = false;
  }, [status]);

  useEffect(() => {
    void window.chickadee?.idle?.setThreshold?.(autoIdleMinutes * 60);
  }, [autoIdleMinutes]);

  useEffect(
    () =>
      window.chickadee?.idle?.onSystemIdle?.((idle) => {
        const decision = decideIdleStatus({ current: statusRef.current, idle, autoSet: autoSetRef.current });
        if (!decision) return;
        autoSetRef.current = decision.autoSet;
        applyRef.current(decision.status);
      }),
    [],
  );
}
