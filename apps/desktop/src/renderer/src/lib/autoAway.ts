import type { PresenceStatus } from '@chickadee/shared';

export interface AwayDecision {
  status: PresenceStatus;
  /** Whether the resulting status was set by auto-away, so only IT may be undone. */
  autoSet: boolean;
}

/**
 * Auto-away only ever moves 'online' → 'away', and only ever restores what it
 * set. 'dnd' is an explicit intent and is never touched — the bug every chat
 * app has shipped once — and an Away the user chose by hand is never "restored"
 * to Online on the next keypress either. Null means leave the status alone.
 */
export function decideAwayStatus(p: {
  current: PresenceStatus;
  idle: boolean;
  autoSet: boolean;
}): AwayDecision | null {
  if (p.idle) {
    return p.current === 'online' ? { status: 'away', autoSet: true } : null;
  }
  return p.autoSet && p.current === 'away' ? { status: 'online', autoSet: false } : null;
}
