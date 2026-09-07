import { useRef } from 'react';
import type { ClientMessage, ServerMessage } from '@chickadee/shared';
import { createSendLink } from '../webrtc/fileTransferLink';
import { MAX_QUEUED_SERVES, canStartFetch } from '../webrtc/soundboardSyncPolicy';
import type { FileLinkRegistry } from './linkRegistry';

export interface SoundboardServeArgs {
  links: FileLinkRegistry;
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
  enabled: boolean;
  customEnabled: boolean;
  /**
   * Hashes of this device's OWN clips currently marked shared — the only thing
   * it will serve. Possessing a hash in the cache is NOT authorization to hand
   * it out: the cache also holds clips deactivated since and clips synced from
   * third parties.
   */
  activeOwnHashes: ReadonlySet<string>;
}

export interface SoundboardServe {
  handleFetchRequest: (msg: Extract<ServerMessage, { type: 'soundboard-fetch-request' }>) => Promise<void>;
  /** A request was torn down here — drop what it still has queued and free the slots it holds. */
  releaseRequest: (requestId: string) => void;
  /** Serving stops entirely (feature off, unmount): drop the queue and the in-flight count with it. */
  reset: () => void;
}

/** A whole fetch-request waiting for a free send slot — one queued entry becomes one connection. */
interface QueuedSend {
  requestId: string;
  toPeerId: string;
  /** Index-aligned with the request's hashes; null = not servable, skipped on the wire. */
  hashes: (string | null)[];
}

/** The possessor side: serve what this device is currently sharing, over one link per request. */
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

  /**
   * Ids of the send links currently open, and the requests still waiting for
   * one. Both are hook-level, so SOUNDBOARD_FETCH_CONCURRENCY bounds this
   * device's uploads across every requester at once rather than per request.
   * Scoped per request it multiplied by the room: three peers joining together
   * each get their own request, so a possessor opened concurrent uploads per
   * newcomer on one uplink — the one already carrying its voice and, possibly,
   * the stage.
   */
  const activeSendIdsRef = useRef<Set<string>>(new Set());
  const sendQueueRef = useRef<QueuedSend[]>([]);

  const drainSendQueue = (): void => {
    while (canStartFetch(activeSendIdsRef.current.size) && sendQueueRef.current.length > 0) {
      const next = sendQueueRef.current.shift() as QueuedSend;
      activeSendIdsRef.current.add(next.requestId);
      startSendLink(next, () => {
        activeSendIdsRef.current.delete(next.requestId);
        drainSendQueue();
      });
    }
  };

  /**
   * The counter can only self-heal through a link's own callbacks, and the
   * fetch-cancel dispatch closes the matching link WITHOUT settling it — which,
   * the cap being global, would strand a slot for the session instead of for
   * one request.
   */
  const releaseRequest = (requestId: string): void => {
    sendQueueRef.current = sendQueueRef.current.filter((s) => s.requestId !== requestId);
    activeSendIdsRef.current.delete(requestId);
    drainSendQueue();
  };

  const reset = (): void => {
    sendQueueRef.current = [];
    activeSendIdsRef.current.clear();
  };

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
    // back onto their ORIGINAL positions. Payload order IS the index both sides
    // settle by — nothing on the wire names a clip — so any misalignment here
    // would deliver one clip's bytes under another's identity.
    const probeAt = shareable.flatMap((hash, index) => (hash === null ? [] : [index]));
    const probed = await bridge.soundboard.cache.hasMany(probeAt.map((index) => shareable[index] as string));
    const haveResults = msg.hashes.map(() => false);
    probeAt.forEach((originalIndex, i) => {
      haveResults[originalIndex] = probed[i] ?? false;
    });

    if (!haveResults.some(Boolean)) {
      // Nothing to send at all — one cancel settles the whole request.
      sendRef.current({ type: 'soundboard-fetch-cancel', to: msg.from, requestId: msg.requestId, reason: 'unavailable' });
      return;
    }
    // Backlog past the cap is declined rather than queued: a requester settles a
    // decline at once and retries after a backoff, where a place in a very long
    // queue just runs down its idle watchdog in silence.
    if (sendQueueRef.current.length >= MAX_QUEUED_SERVES) {
      sendRef.current({ type: 'soundboard-fetch-cancel', to: msg.from, requestId: msg.requestId, reason: 'busy' });
      return;
    }

    // Partial servability needs no messages of its own any more: an unservable
    // hash rides the link as a null payload, which the sender turns into one
    // `skip` frame, and the requester settles that index off it.
    sendQueueRef.current.push({
      requestId: msg.requestId,
      toPeerId: msg.from,
      hashes: msg.hashes.map((hash, index) => (haveResults[index] ? hash : null)),
    });
    drainSendQueue();
  };

  const startSendLink = (queued: QueuedSend, onSettled: () => void): void => {
    const { requestId, toPeerId, hashes } = queued;
    if (linksRef.current.has(requestId)) {
      onSettled();
      return;
    }
    let settled = false;
    const settleOnce = (): void => {
      if (settled) return;
      settled = true;
      closeLink(requestId);
      onSettled();
    };
    const link = createSendLink({
      transferId: requestId,
      // Read one clip at a time, inside the pump: all 32 up front would be ~8MB
      // resident per link. A clip that vanished between has() and read() (the
      // user deleted it, or the sweep evicted it) resolves null and is skipped,
      // so the rest of the request still runs.
      payloads: hashes.map((hash) => async () => {
        if (hash === null) return null;
        const bytes = await window.chickadee?.soundboard.cache.read(hash);
        // IPC-delivered bytes are always backed by a real ArrayBuffer (never SharedArrayBuffer).
        return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>]) : null;
      }),
      iceServers: iceServersRef.current,
      sendSignal: (payload) =>
        sendRef.current({ type: 'soundboard-fetch-signal', to: toPeerId, requestId, ...payload }),
      cb: { onProgress: () => {}, onDone: settleOnce, onError: settleOnce, onPeerCancel: settleOnce },
    });
    linksRef.current.set(requestId, link);
  };

  return { handleFetchRequest, releaseRequest, reset };
}
