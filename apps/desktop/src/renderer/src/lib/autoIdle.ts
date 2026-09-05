import type { PresenceStatus } from '@chickadee/shared';

export interface IdleDecision {
  status: PresenceStatus;
  /** Whether the resulting status was set by auto-idle, so only IT may be undone. */
  autoSet: boolean;
}

/**
 * Auto-idle only ever moves 'online' → 'idle', and only ever restores what it
 * set. 'dnd' is an explicit intent and is never touched — the bug every chat
 * app has shipped once — and an Idle the user chose by hand is never "restored"
 * to Online on the next keypress either. Null means leave the status alone.
 */
export function decideIdleStatus(p: {
  current: PresenceStatus;
  idle: boolean;
  autoSet: boolean;
}): IdleDecision | null {
  if (p.idle) {
    return p.current === 'online' ? { status: 'idle', autoSet: true } : null;
  }
  return p.autoSet && p.current === 'idle' ? { status: 'online', autoSet: false } : null;
}
