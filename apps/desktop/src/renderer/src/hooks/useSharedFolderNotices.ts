import { useCallback, useRef, useState } from 'react';
import type { PeerId, ServerMessage } from '@chickadee/shared';

export interface SharedFolderNotices {
  /** Sessions of hosts that made this client a Trusted Folder Viewer. */
  grantedSessions: ReadonlySet<PeerId>;
  handleNotice: (msg: Extract<ServerMessage, { type: 'shared-folder-notice' }>) => void;
  /** Every welcome passes through; only a new session invalidates what was granted to the old one. */
  handleWelcome: (selfId: PeerId) => void;
}

/**
 * The Trusted Folder Viewer's half of the directed notices (useSharedFolderHost
 * sends them). Hosts re-send to whichever sessions are current, so a session
 * id is the whole key: a host that
 * reconnects has a new one and is re-granted, and a stale grant simply stops
 * matching anyone. The host still authorizes every request; a notice only
 * decides whether a button shows.
 */
export function useSharedFolderNotices(): SharedFolderNotices {
  const [grantedSessions, setGranted] = useState<ReadonlySet<PeerId>>(() => new Set());
  const selfIdRef = useRef('');

  const handleNotice = useCallback((msg: Extract<ServerMessage, { type: 'shared-folder-notice' }>): void => {
    setGranted((prev) => {
      if (prev.has(msg.from) === msg.shared) return prev;
      const next = new Set(prev);
      if (msg.shared) next.add(msg.from);
      else next.delete(msg.from);
      return next;
    });
  }, []);

  // Cleared in the listener rather than an effect: a host's notice to the new
  // session can arrive before the welcome has rendered, and must not be wiped.
  const handleWelcome = useCallback((selfId: PeerId): void => {
    if (selfIdRef.current === selfId) return;
    selfIdRef.current = selfId;
    setGranted(new Set());
  }, []);

  return { grantedSessions, handleNotice, handleWelcome };
}
