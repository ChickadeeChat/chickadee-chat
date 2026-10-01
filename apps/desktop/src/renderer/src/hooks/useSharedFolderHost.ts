import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { NonMirrorMessage } from '@chickadee/shared';
import { readShareHost, subscribeShareHost, writeShareHost } from '../lib/sharedFolderHost';
import { noticeTargets, shareHost, type ShareHost } from '../lib/sharedFolderPolicy';
import { store } from '../lib/settings';
import type { SetMirror } from '../lib/localPeer';
import { usePresence } from './usePresence';
import { useSetting } from './useSetting';
import { useSharedFolderStatus } from './useSharedFolderStatus';

const NO_TARGETS = { sessionIds: [] as string[], key: '' };

/** A slice of this client's share, for a leaf that shows it. */
export function useShareHost<T>(select: (host: ShareHost) => T): T {
  return useSyncExternalStore(subscribeShareHost, () => select(readShareHost()));
}

/**
 * Decides this client's share once and publishes it: the snapshot every
 * consumer reads, the `shared-folder-state` mirror (Everyone mode), and the
 * directed notices a Trusted-viewers share sends instead, so nobody else can
 * tell it exists. Called once, by useFileTransfers.
 */
export function useSharedFolderHost(args: { setMirror: SetMirror; send: (message: NonMirrorMessage) => void }): ShareHost {
  const [enabled] = useSetting('sharedFolderEnabled');
  const [spaces] = useSetting('sharedFolderSpaces');
  const [viewers] = useSetting('trustedFolderViewers');
  const [spaceId] = useSetting('activeSpaceId');
  const [records] = useSetting('spaces');
  const connected = usePresence((s) => s.status === 'connected');
  const liveOff = usePresence((s) => s.sharedFoldersOff);
  const ready = useSharedFolderStatus(false)?.state === 'ready';
  const record = records.find((s) => s.id === spaceId);
  const spaceName = record?.name;
  const spaceOff = connected ? liveOff : (record?.sharedFoldersOff ?? false);
  const host = useMemo(
    () => shareHost({ enabled, ready, spaceId, spaceName, spaceOff, spaces, viewers }),
    [enabled, ready, spaceId, spaceName, spaceOff, spaces, viewers],
  );
  useEffect(() => writeShareHost(host), [host]);

  const { setMirror, send } = args;
  const everyone = host.audience === 'everyone';
  useEffect(() => {
    setMirror('shared-folder-state', { shared: everyone });
  }, [everyone, setMirror]);

  const targets = usePresence(
    (s) => (host.audience === 'trusted' ? noticeTargets(s.spacePresence, store.getUserId(), host.trusted) : NO_TARGETS),
    (a, b) => a.key === b.key,
  );
  const connectionKey = usePresence((s) => (s.status === 'connected' ? (s.selfId ?? '') : ''));
  const sendRef = useRef(send);
  sendRef.current = send;
  const targetsRef = useRef(targets.sessionIds);
  targetsRef.current = targets.sessionIds;
  const sentRef = useRef(new Set<string>());
  const sentOnRef = useRef('');
  useEffect(() => {
    // A new connection is a new session everywhere; nothing sent on the old one counts.
    if (sentOnRef.current !== connectionKey) {
      sentOnRef.current = connectionKey;
      sentRef.current = new Set();
    }
    if (!connectionKey) return;
    const next = new Set(targetsRef.current);
    for (const to of next) if (!sentRef.current.has(to)) sendRef.current({ type: 'shared-folder-notice', to, shared: true });
    for (const to of sentRef.current) if (!next.has(to)) sendRef.current({ type: 'shared-folder-notice', to, shared: false });
    sentRef.current = next;
  }, [targets.key, connectionKey]);

  return host;
}
