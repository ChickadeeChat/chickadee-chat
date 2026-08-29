import { useRef } from 'react';
import type { ClientMessage, ServerMessage } from '@chickadee/shared';
import { createSendLink } from '../webrtc/fileTransferLink';
import { makeBatchFileId } from '../webrtc/fileTransferPolicy';
import { canStartFetch } from '../webrtc/soundboardSyncPolicy';
import type { SoundboardLinkRegistry } from './soundboardLinkRegistry';

export interface SoundboardServeArgs {
  links: SoundboardLinkRegistry;
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
  enabled: boolean;
  customEnabled: boolean;
  /**
   * Hashes of this device's OWN clips in a currently-shared category — the only
   * thing it will serve. Possessing a hash in the cache is NOT authorization to
   * hand it out: the cache also holds clips retracted since (Inactive
   * categories) and clips synced from third parties.
   */
  activeOwnHashes: ReadonlySet<string>;
}

export interface SoundboardServe {
  handleFetchRequest: (msg: Extract<ServerMessage, { type: 'soundboard-fetch-request' }>) => Promise<void>;
}

/** The possessor side: serve what this device is currently sharing, and cancel
 *  per clip for everything it declines, so the requester's slot is freed. */
export function useSoundboardServe(args: SoundboardServeArgs): SoundboardServe {
  const { links, send, iceServers, enabled, customEnabled, activeOwnHashes } = args;
  const { linksRef, closeLink } = links;

  const sendRef = useRef(send);
  sendRef.current = send;
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const customEnabledRef = useRef(customEnabled);
  customEnabledRef.current = customEnabled;
  // A ref, not an effect dependency: this only gates the POSSESSOR side, so a
  // change to the local library must never re-run the requester's planning effect.
  const activeOwnHashesRef = useRef(activeOwnHashes);
  activeOwnHashesRef.current = activeOwnHashes;

  // Possessor side. Two gates, in this order, BEFORE the cache is consulted:
  //   1. customEnabled — turning custom clips off must stop SERVING them, not
  //      merely stop advertising them, or a peer with a stale manifest keeps
  //      pulling successfully.
  //   2. activeOwnHashes — possession is not authorization. It also stops the
  //      request doubling as an existence oracle: a hash failing the filter is
  //      indistinguishable from one this device never had.
  const handleFetchRequest = async (msg: Extract<ServerMessage, { type: 'soundboard-fetch-request' }>): Promise<void> => {
    if (!enabledRef.current || !customEnabledRef.current || !window.chickadee) return;
    const bridge = window.chickadee;
    const shareable = msg.hashes.map((hash) => (activeOwnHashesRef.current.has(hash) ? hash : null));
    // Probe only the shareable hashes in one batch, then scatter the answers
    // back onto their ORIGINAL positions. `servable.index` below is an index
    // into msg.hashes and becomes the derived per-clip transfer id, so any
    // misalignment here would serve one clip's bytes under another's id.
    const probeAt = shareable.flatMap((hash, index) => (hash === null ? [] : [index]));
    const probed = await bridge.soundboard.cache.hasMany(probeAt.map((index) => shareable[index] as string));
    const haveResults = msg.hashes.map(() => false);
    probeAt.forEach((originalIndex, i) => {
      haveResults[originalIndex] = probed[i] ?? false;
    });
    const servable = msg.hashes
      .map((hash, index) => (haveResults[index] ? { hash, index } : null))
      .filter((v): v is { hash: string; index: number } => v !== null);

    if (servable.length === 0) {
      // Nothing to send at all — one root-id cancel settles the whole request.
      sendRef.current({ type: 'soundboard-fetch-cancel', to: msg.from, requestId: msg.requestId, reason: 'unavailable' });
      return;
    }

    // PARTIAL servability must be reported per clip: say nothing about a hash
    // we are not sending and the requester waits on a link that will never be
    // created, holding a concurrency slot for the session. Derived ids, so each
    // cancels exactly one clip rather than the whole request.
    for (const index of msg.hashes.keys()) {
      if (haveResults[index]) continue;
      cancelServedClip(msg.requestId, index, msg.from);
    }

    let cursor = 0;
    let activeCount = 0;
    const startNext = (): void => {
      while (canStartFetch(activeCount) && cursor < servable.length) {
        const { hash, index } = servable[cursor];
        cursor += 1;
        activeCount += 1;
        void startSendLink(msg.requestId, index, hash, msg.from, () => {
          activeCount -= 1;
          startNext();
        });
      }
    };
    startNext();
  };

  /**
   * Tell the requester this ONE clip isn't coming, using its derived id. Every
   * possessor-side path that declines to open a send link must call this, or
   * the requester's per-clip callback never fires (see handleFetchRequest).
   */
  const cancelServedClip = (rootRequestId: string, index: number, toPeerId: string): void => {
    sendRef.current({
      type: 'soundboard-fetch-cancel',
      to: toPeerId,
      requestId: makeBatchFileId(rootRequestId, index),
      reason: 'unavailable',
    });
  };

  const startSendLink = async (
    rootRequestId: string,
    index: number,
    hash: string,
    toPeerId: string,
    onSettled: () => void,
  ): Promise<void> => {
    const derivedId = makeBatchFileId(rootRequestId, index);
    if (linksRef.current.has(derivedId) || !window.chickadee) {
      cancelServedClip(rootRequestId, index, toPeerId);
      onSettled();
      return;
    }
    const bytes = await window.chickadee.soundboard.cache.read(hash);
    if (!bytes) {
      // Vanished between has() and read() (e.g. the user just deleted it, or the
      // cache sweep evicted it). Silent to the USER, but never silent to the
      // requester — it's counting on one callback per requested clip.
      cancelServedClip(rootRequestId, index, toPeerId);
      onSettled();
      return;
    }
    // IPC-delivered bytes are always backed by a real ArrayBuffer (never SharedArrayBuffer).
    const file = new File([bytes as Uint8Array<ArrayBuffer>], hash);
    let settled = false;
    const settleOnce = (): void => {
      if (settled) return;
      settled = true;
      closeLink(derivedId);
      onSettled();
    };
    const link = createSendLink({
      transferId: derivedId,
      file,
      iceServers: iceServersRef.current,
      sendSignal: (payload) =>
        sendRef.current({ type: 'soundboard-fetch-signal', to: toPeerId, requestId: derivedId, ...payload }),
      cb: { onProgress: () => {}, onDone: settleOnce, onError: settleOnce, onPeerCancel: settleOnce },
    });
    linksRef.current.set(derivedId, link);
  };

  return { handleFetchRequest };
}
