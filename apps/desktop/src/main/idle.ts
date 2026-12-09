import { powerMonitor } from 'electron';
import { pushToRenderer } from './mainWindow';
import { getSettings, onSettingChange } from './settings';

/** A minutes-resolution feature: 30s is a 10% error at the 5-minute floor and costs nothing. */
const POLL_MS = 30_000;

let thresholdS = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let idle = false;
let locked = false;

/** Transitions only: the renderer decides what one means for `status`. Main never writes it. */
function push(next: boolean): void {
  if (next === idle) return;
  idle = next;
  pushToRenderer('chickadee:system-idle', idle);
}

function poll(): void {
  push(thresholdS > 0 && (locked || powerMonitor.getSystemIdleTime() >= thresholdS));
}

function reschedule(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (thresholdS > 0) timer = setInterval(poll, POLL_MS);
  poll();
}

/** 0 disables. */
function setIdleThreshold(minutes: number): void {
  thresholdS = Math.max(0, Math.floor(minutes * 60));
  reschedule();
}

export function configureIdle(): void {
  const follow = (): void => setIdleThreshold(getSettings().autoAwayMinutes);
  follow();
  onSettingChange(['autoAwayMinutes'], follow);
  // Locking the screen is idle NOW: the common case a 30s poll would otherwise
  // report late, and unlocking re-evaluates rather than assuming activity.
  powerMonitor.on('lock-screen', () => {
    locked = true;
    poll();
  });
  powerMonitor.on('unlock-screen', () => {
    locked = false;
    poll();
  });
}
