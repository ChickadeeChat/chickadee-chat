import { useEffect, useRef } from 'react';

import { decideAwayStatus } from '../lib/autoAway';
import { useSetting } from './useSetting';

/**
 * Main detects (powerMonitor, pushed on transitions only); this decides. Main
 * never writes `status` itself: its copy of the settings never reaches the
 * renderer's store, which is what the UI shows and useCustomStatus announces.
 */
export function useAutoAway(): void {
  const [status, applyStatus] = useSetting('status');
  const autoSetRef = useRef(false);
  const statusRef = useRef(status);
  statusRef.current = status;
  const applyRef = useRef(applyStatus);
  applyRef.current = applyStatus;

  // A manual change to anything but Away ends any auto-away episode, so a later
  // return to activity can't "restore" a status the user has since chosen.
  useEffect(() => {
    if (status !== 'away') autoSetRef.current = false;
  }, [status]);

  useEffect(
    () =>
      window.chickadee?.idle?.onSystemIdle?.((idle) => {
        const decision = decideAwayStatus({ current: statusRef.current, idle, autoSet: autoSetRef.current });
        if (!decision) return;
        autoSetRef.current = decision.autoSet;
        applyRef.current(decision.status);
      }),
    [],
  );
}
