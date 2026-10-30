import { useCallback, useEffect, useRef, useState } from 'react';
import type { PeerId, ServerMessage } from '@chickadee/shared';
import { browsableUserIds } from '../lib/sharedFolderPolicy';
import { store } from '../lib/settings';
import { useCurrentRoom } from './useCurrentRoom';
import { usePresence } from './usePresence';
import { useShareHost } from './useSharedFolderHost';

export interface SharedFolderViewer {
  /** Users whose shared folder this client may browse right now. */
  browsable: ReadonlySet<string>;
  handleNotice: (msg: Extract<ServerMessage, { type: 'shared-folder-notice' }>) => void;
  /** Every welcome passes through; only a new session invalidates what was granted to the old one. */
  handleWelcome: (selfId: PeerId) => void;
  /** The host's session turned this client away, so its notice withdrawing the grant never arrived. */
  revoke: (host: PeerId) => void;
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((id) => b.has(id));

/**
 * The viewer's side of the shared folder: which hosts granted this client a
 * Trusted-viewers share (useSharedFolderHost sends the notices), and so whose
 * folders it may browse. Hosts re-send to whichever sessions are current, so a
 * session id is the whole key: a host that reconnects has a new one and is
 * re-granted, and a stale grant simply stops matching anyone. The host still
 * authorizes every request; a grant only decides whether a button shows.
 */
export function useSharedFolderViewer(): SharedFolderViewer {
  const [granted, setGranted] = useState<ReadonlySet<PeerId>>(() => new Set());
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

  const revoke = useCallback((host: PeerId): void => {
    setGranted((prev) => {
      if (!prev.has(host)) return prev;
      const next = new Set(prev);
      next.delete(host);
      return next;
    });
  }, []);

  const spaceOff = useShareHost((h) => h.spaceOff);
  // The server drops every notice while the owner's switch is off, a host's
  // withdrawal included; hosts re-send to whoever is current when it comes back on.
  useEffect(() => {
    if (spaceOff) setGranted(new Set());
  }, [spaceOff]);
  const currentRoomId = useCurrentRoom();
  const browsable = usePresence((s) => browsableUserIds(s.spacePresence, s.statuses, store.getUserId(), granted, spaceOff, currentRoomId), sameSet);

  return { browsable, handleNotice, handleWelcome, revoke };
}
