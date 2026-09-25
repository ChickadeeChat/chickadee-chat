import { useCallback, useEffect, useRef, useState } from 'react';
import type { NonMirrorMessage, PeerId, ServerMessage } from '@chickadee/shared';

export interface SharedFolderNoticesArgs {
  send: (message: NonMirrorMessage) => void;
  /** Session ids that should hold a notice right now. */
  targets: string[];
  /** Their signature: the effect keys on it, never on the array. */
  targetsKey: string;
  /** This client's session while connected, '' otherwise. */
  connectionKey: string;
}

export interface SharedFolderNotices {
  /** Sessions of hosts that made this client a Trusted Folder Viewer. */
  grantedSessions: ReadonlySet<PeerId>;
  handleNotice: (msg: Extract<ServerMessage, { type: 'shared-folder-notice' }>) => void;
  /** Every welcome passes through; only a new session invalidates what was granted to the old one. */
  handleWelcome: (selfId: PeerId) => void;
}

/**
 * The Trusted Folder Viewers' directed notices, both halves. Hosts re-send to whichever
 * sessions are current, so a session id is the whole key: a host that
 * reconnects has a new one and is re-granted, and a stale grant simply stops
 * matching anyone. The host still authorizes every request; a notice only
 * decides whether a button shows.
 */
export function useSharedFolderNotices(args: SharedFolderNoticesArgs): SharedFolderNotices {
  const [grantedSessions, setGranted] = useState<ReadonlySet<PeerId>>(() => new Set());
  const argsRef = useRef(args);
  argsRef.current = args;
  const sentRef = useRef(new Set<string>());
  const sentOnRef = useRef('');
  const selfIdRef = useRef('');

  useEffect(() => {
    const { send, targets, connectionKey } = argsRef.current;
    // A new connection is a new session everywhere; nothing sent on the old one counts.
    if (sentOnRef.current !== connectionKey) {
      sentOnRef.current = connectionKey;
      sentRef.current = new Set();
    }
    if (!connectionKey) return;
    const next = new Set(targets);
    for (const to of next) if (!sentRef.current.has(to)) send({ type: 'shared-folder-notice', to, shared: true });
    for (const to of sentRef.current) if (!next.has(to)) send({ type: 'shared-folder-notice', to, shared: false });
    sentRef.current = next;
    // The key IS the targets; the array is read through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args.targetsKey, args.connectionKey]);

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
