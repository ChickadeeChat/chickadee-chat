import type { ClientMessage, NonMirrorMessage, PeerId, ServerMessage, SharedFolderRequest } from '@chickadee/shared';
import {
  createReceiveLink,
  createSendLink,
  type FileLink,
  type FileSignalPayload,
  type RateLimitSource,
  type ReceiveLinkOptions,
  type SendLinkOptions,
} from './fileTransferLink';
import { readPresence, subscribePresence } from '../lib/presence';
import { allowsDirectLink, openSignal, sealSignal } from '../lib/spaceCipher';

/**
 * A pull: one peer asks another for content it holds, and the holder serves it
 * over one dedicated link carrying every item of the request in order. Each
 * family pulls on its own message family (protocol.ts); this module is the one
 * place their shared lifecycle lives. A family supplies what to ask for, how to
 * serve it, where the bytes land, and its numbers.
 *
 * Signals and cancels are bound to a session: a request's to the peer it went
 * to, a serve's to the peer that asked. The two directions keep separate maps,
 * so an id one side minted can never resolve to the other side's link.
 *
 * Only a remote or link end reaches a family's callbacks. What the family ends
 * itself (`cancel`, `reset`) it already knows about, and calling back into it
 * from there is how an end gets settled twice.
 *
 * The requester's watchdog ends a request after `idleTimeoutMs` with no answer,
 * no signal and no progress; the link's own timers cannot see a connected peer
 * that simply stops sending. Accepted: a peer trickling one chunk per window
 * holds one request slot until it leaves, bounded by what the family's payload
 * caps and budgets let it cost. The gone-session watch is that watchdog firing
 * early: the server drops a relay to a session it no longer has, so nothing else
 * would end a request to a gone session before the watchdog.
 */

export type PullFamily = 'chat-image' | 'soundboard' | 'shared-folder' | 'file';

// The shared folder's request travels as a box (`sealsRequest` below), so its body is what that box seals.
type RequestMessage<F extends PullFamily> = F extends 'shared-folder'
  ? { type: 'shared-folder-fetch-request'; from: PeerId; requestId: string } & SharedFolderRequest
  : Extract<ServerMessage, { type: `${F}-fetch-request` }>;
type RequestBody<F extends PullFamily> = F extends 'shared-folder'
  ? SharedFolderRequest
  : Omit<Extract<ClientMessage, { type: `${F}-fetch-request` }>, 'type' | 'to' | 'requestId'>;

interface Addressed {
  from: PeerId;
  requestId: string;
}

interface SignalMessage extends Addressed {
  box: string;
}

interface CancelMessage extends Addressed {
  reason?: string;
}

/** How a request ended without finishing. A cancel over the channel reads as declined `cancelled`. */
export type PullFailure = { kind: 'declined'; reason: string } | { kind: 'error'; reason: string } | { kind: 'timeout' };

export interface PullRequest<F extends PullFamily> {
  to: PeerId;
  body: RequestBody<F>;
  payloads: ReceiveLinkOptions['payloads'];
  rateLimit?: RateLimitSource;
  on?: {
    progress?: (bytes: number) => void;
    payload?: (index: number, ok: boolean) => void;
    done?: () => void;
    /** `outstanding` lists the indices no `payload` call settled. */
    fail?: (failure: PullFailure, outstanding: number[]) => void;
  };
}

/** A started serve's own events: exactly one of `done` and `end`, and only for an end the family did not cause. */
export interface ServeHandlers {
  progress?: (bytes: number) => void;
  payload?: (index: number, ok: boolean) => void;
  done?: () => void;
  end?: (failure: PullFailure) => void;
}

export type ServeStart =
  | { payloads: SendLinkOptions['payloads']; throttle?: SendLinkOptions['throttle']; on?: ServeHandlers }
  | { decline: string };

/**
 * `start` runs when the serve gets a send slot, so what it checks is judged at
 * the moment of serving. A pool holds one serve per `key` at most; `meta` rides
 * along for `withdraw` to judge by.
 */
export type ServeDecision<M = unknown> =
  | { decline: string }
  | { pool?: string; key?: string; meta?: M; start: () => ServeStart | Promise<ServeStart> };

export interface ServeView<M = unknown> {
  id: string;
  to: PeerId;
  pool: string;
  meta: M;
}

export interface PullOptions<F extends PullFamily, M = unknown> {
  family: F;
  send: (message: NonMirrorMessage) => void;
  iceServers: () => RTCIceServer[];
  idleTimeoutMs: number;
  /** Distinct peers asked at once. Omitted, every request goes out at once. */
  requestConcurrency?: number;
  /** Send links open at once per pool, and how many more serves may wait for one. A decision's pool defaults to `default`. */
  pools: Record<string, { concurrency: number; maxQueued: number }>;
  /** Read on each inbound message; omitted means always. A message while inactive is dropped unanswered. */
  active?: () => boolean;
  /** Synchronous, so every inbound request is answered exactly once. */
  onRequest: (msg: RequestMessage<F>) => ServeDecision<M>;
}

export interface Pull<F extends PullFamily, M = unknown> {
  request: (request: PullRequest<F>) => string;
  /** Give up on a request: tells the peer over the channel and over signaling, and calls nothing back. */
  cancel: (id: string) => void;
  /** Routes this family's messages from `subscribe` and ends requests to sessions that leave, until the returned function is called. */
  watch: (subscribe: (listener: (message: ServerMessage) => void) => () => void) => () => void;
  /**
   * Ends every serve `reasonFor` names a reason for, telling its requester that
   * reason, and calls nothing back. Returns the ones that had started, whose
   * owner may have something of its own to settle.
   */
  withdraw: (reasonFor: (serve: ServeView<M>) => string | null) => ServeView<M>[];
  /** Ends everything, tells every peer, calls nothing back. The pull stays usable. */
  reset: () => void;
}

/**
 * A serve of content-addressed items, index-aligned with the request: payload
 * order is all that names an item on the wire, so one this side does not own or
 * no longer holds rides as a skip rather than shifting the rest onto the wrong
 * hashes.
 */
export async function serveFromCache(
  hashes: string[],
  cache: {
    owns: (hash: string) => boolean;
    has: (hashes: string[]) => Promise<boolean[]>;
    read: (hash: string) => Promise<Uint8Array | null>;
  },
): Promise<ServeStart> {
  const probeAt = hashes.flatMap((hash, index) => (cache.owns(hash) ? [index] : []));
  const held = await cache.has(probeAt.map((index) => hashes[index]));
  const servable = hashes.map(() => false);
  probeAt.forEach((index, i) => {
    servable[index] = held[i] ?? false;
  });
  if (!servable.some(Boolean)) return { decline: 'unavailable' };
  return {
    // Read inside the pump, one at a time: resolved up front, a whole request would sit in memory per link.
    payloads: hashes.map((hash, index) => async () => {
      if (!servable[index]) return null;
      const bytes = await cache.read(hash);
      // IPC-delivered bytes are always backed by a real ArrayBuffer (never SharedArrayBuffer).
      return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>]) : null;
    }),
  };
}

interface OpenRequest<F extends PullFamily> extends PullRequest<F> {
  id: string;
  sent: boolean;
  denied?: true;
  settled: Set<number>;
  refused?: true;
  link?: FileLink;
  timer?: ReturnType<typeof setTimeout>;
}

interface Serve<M> extends ServeView<M> {
  key?: string;
  state: 'queued' | 'starting' | 'active';
  start: () => ServeStart | Promise<ServeStart>;
  refused?: true;
  link?: FileLink;
  on?: ServeHandlers;
}

export function createPull<F extends PullFamily, M = unknown>(opts: PullOptions<F, M>): Pull<F, M> {
  const types = {
    request: `${opts.family}-fetch-request`,
    signal: `${opts.family}-fetch-signal`,
    cancel: `${opts.family}-fetch-cancel`,
  };
  // Only the shared folder's request names content (catalog paths, a revision), so only it is sealed like a signal.
  const sealsRequest = opts.family === 'shared-folder';
  const requests = new Map<string, OpenRequest<F>>();
  const serves = new Map<string, Serve<M>>();
  let draining = false;

  const wire = (message: Record<string, unknown>): void => opts.send(message as unknown as NonMirrorMessage);
  const sendCancel = (to: PeerId, requestId: string, reason: string): void =>
    wire({ type: types.cancel, to, requestId, reason });
  const signalTo =
    (to: PeerId, requestId: string) =>
    (payload: FileSignalPayload): void =>
      sealSignal(to, types.signal, requestId, payload, (box) => wire({ type: types.signal, to, requestId, box }));

  // A request that never got a link still holds whatever its IOs opened up
  // front: a single-file save's .part, which would refuse the retry's save.
  const abortPayloads = (r: OpenRequest<F>): void => {
    for (const payload of r.payloads) void payload.io.abort().catch(() => undefined);
  };

  const arm = (r: OpenRequest<F>): void => {
    clearTimeout(r.timer);
    r.timer = setTimeout(() => {
      r.link?.cancel();
      end(r, { kind: 'timeout' }, true);
    }, opts.idleTimeoutMs);
  };

  const end = (r: OpenRequest<F>, failure: PullFailure | null, tellPeer: boolean): void => {
    if (requests.get(r.id) !== r) return;
    requests.delete(r.id);
    clearTimeout(r.timer);
    if (r.link) r.link.close();
    else abortPayloads(r);
    if (tellPeer) sendCancel(r.to, r.id, 'cancelled');
    if (failure) {
      const outstanding = r.payloads.map((_, index) => index).filter((index) => !r.settled.has(index));
      r.on?.fail?.(failure, outstanding);
    } else {
      r.on?.done?.();
    }
    startRequests();
  };

  const startRequests = (): void => {
    const cap = opts.requestConcurrency;
    const busy = new Set<PeerId>();
    for (const r of requests.values()) if (r.sent) busy.add(r.to);
    for (const r of requests.values()) {
      if (r.sent || r.denied) continue;
      if (!allowsDirectLink(r.to)) {
        // A microtask later, like every other end: inside `request()` the caller would not have its id yet.
        r.denied = true;
        queueMicrotask(() => end(r, { kind: 'declined', reason: 'denied' }, false));
        continue;
      }
      if (cap !== undefined) {
        if (busy.size >= cap) return;
        if (busy.has(r.to)) continue;
        busy.add(r.to);
      }
      r.sent = true;
      if (sealsRequest) sealSignal(r.to, types.request, r.id, r.body, (box) => wire({ type: types.request, to: r.to, requestId: r.id, box }));
      else wire({ type: types.request, to: r.to, requestId: r.id, ...r.body });
      arm(r);
    }
  };

  const openReceiveLink = (r: OpenRequest<F>): FileLink => {
    const live = (): boolean => requests.get(r.id) === r;
    return createReceiveLink({
      transferId: r.id,
      payloads: r.payloads,
      iceServers: opts.iceServers(),
      sendSignal: signalTo(r.to, r.id),
      rateLimit: r.rateLimit,
      cb: {
        onProgress: (bytes) => {
          if (!live()) return;
          arm(r);
          r.on?.progress?.(bytes);
        },
        onPayload: (index, ok) => {
          if (!live()) return;
          r.settled.add(index);
          arm(r);
          r.on?.payload?.(index, ok);
        },
        onDone: () => end(r, null, false),
        onError: (reason) => end(r, { kind: 'error', reason }, true),
        onPeerCancel: () => end(r, { kind: 'declined', reason: 'cancelled' }, false),
      },
    });
  };

  const endServe = (s: Serve<M>, failure: PullFailure | null): void => {
    if (serves.get(s.id) !== s) return;
    serves.delete(s.id);
    s.link?.close();
    if (failure?.kind === 'error') sendCancel(s.to, s.id, 'unavailable');
    if (failure) s.on?.end?.(failure);
    else s.on?.done?.();
    drain();
  };

  const launch = (s: Serve<M>, started: ServeStart): void => {
    // Ended while start() was awaited: its requester cancelled, or a reset.
    if (serves.get(s.id) !== s) return;
    if ('decline' in started) {
      serves.delete(s.id);
      sendCancel(s.to, s.id, started.decline);
      drain();
      return;
    }
    s.state = 'active';
    s.on = started.on;
    s.link = createSendLink({
      transferId: s.id,
      payloads: started.payloads,
      iceServers: opts.iceServers(),
      sendSignal: signalTo(s.to, s.id),
      throttle: started.throttle,
      cb: {
        onProgress: (bytes) => s.on?.progress?.(bytes),
        onPayload: (index, ok) => s.on?.payload?.(index, ok),
        onDone: () => endServe(s, null),
        onError: (reason) => endServe(s, { kind: 'error', reason }),
        onPeerCancel: () => endServe(s, { kind: 'declined', reason: 'cancelled' }),
      },
    });
  };

  const startServe = (s: Serve<M>): void => {
    s.state = 'starting';
    let started: ServeStart | Promise<ServeStart>;
    try {
      started = s.start();
    } catch {
      started = { decline: 'unavailable' };
    }
    if (started instanceof Promise) {
      started.then(
        (result) => launch(s, result),
        () => launch(s, { decline: 'unavailable' }),
      );
    } else {
      launch(s, started);
    }
  };

  // Guarded rather than recursive: a start that declines at once frees its slot
  // and calls drain again from inside this loop.
  const drain = (): void => {
    if (draining) return;
    draining = true;
    try {
      for (const [pool, caps] of Object.entries(opts.pools)) {
        for (;;) {
          const members = [...serves.values()].filter((s) => s.pool === pool);
          const next = members.find((s) => s.state === 'queued');
          if (!next || members.filter((s) => s.state !== 'queued').length >= caps.concurrency) break;
          startServe(next);
        }
      }
    } finally {
      draining = false;
    }
  };

  const onRequestMessage = (msg: RequestMessage<F>): void => {
    const { from, requestId } = msg as unknown as Addressed;
    if (serves.has(requestId)) return;
    if (requests.has(requestId)) {
      sendCancel(from, requestId, 'busy');
      return;
    }
    if (!allowsDirectLink(from)) {
      sendCancel(from, requestId, 'denied');
      return;
    }
    let decision: ServeDecision<M>;
    try {
      decision = opts.onRequest(msg);
    } catch {
      decision = { decline: 'unavailable' };
    }
    if ('decline' in decision) {
      sendCancel(from, requestId, decision.decline);
      return;
    }
    const { key, start } = decision;
    const pool = decision.pool ?? 'default';
    const caps = opts.pools[pool];
    const members = [...serves.values()].filter((s) => s.pool === pool);
    const active = members.filter((s) => s.state !== 'queued').length;
    if (
      (active >= caps.concurrency && members.length - active >= caps.maxQueued) ||
      (key !== undefined && members.some((s) => s.key === key))
    ) {
      sendCancel(from, requestId, 'busy');
      return;
    }
    serves.set(requestId, { id: requestId, to: from, pool, key, meta: decision.meta as M, state: 'queued', start });
    drain();
  };

  // The request or serve a signal from `from` belongs to; an id one side minted never resolves in the other's map.
  const sessionOf = (requestId: string, from: PeerId): OpenRequest<F> | Serve<M> | null => {
    const r = requests.get(requestId);
    if (r) return r.sent && r.to === from ? r : null;
    const s = serves.get(requestId);
    return s?.to === from ? s : null;
  };

  const refuse = (session: OpenRequest<F> | Serve<M>): void => {
    if (session.refused) return;
    session.refused = true;
    console.warn(`[pull] ${opts.family} ${session.to} handshake refused`);
  };

  // Cheap routing against live state comes first, so a forged id costs no open.
  const onSignal = (msg: SignalMessage): void => {
    const session = sessionOf(msg.requestId, msg.from);
    if (!session) return;
    openSignal(msg.from, types.signal, msg.requestId, msg.box, (payload) => {
      // It may have ended while the box opened.
      const live = sessionOf(msg.requestId, msg.from);
      if (!live) return;
      if (!payload) return refuse(live);
      if (requests.get(msg.requestId) === live) {
        const r = live as OpenRequest<F>;
        arm(r);
        r.link ??= openReceiveLink(r);
        void r.link.handleSignal(payload);
      } else {
        void (live as Serve<M>).link?.handleSignal(payload);
      }
    });
  };

  const onCancel = (msg: CancelMessage): void => {
    const r = requests.get(msg.requestId);
    if (r) {
      if (r.sent && r.to === msg.from) end(r, { kind: 'declined', reason: msg.reason ?? '' }, false);
      return;
    }
    const s = serves.get(msg.requestId);
    if (s?.to === msg.from) endServe(s, { kind: 'declined', reason: msg.reason ?? 'cancelled' });
  };

  const route = (msg: ServerMessage): void => {
    if (msg.type === types.request && sealsRequest) {
      const { box, ...head } = msg as unknown as SignalMessage & { type: string };
      openSignal(head.from, types.request, head.requestId, box, (body) =>
        body ? onRequestMessage({ ...head, ...body } as unknown as RequestMessage<F>) : sendCancel(head.from, head.requestId, 'denied'),
      );
    } else if (msg.type === types.request) onRequestMessage(msg as RequestMessage<F>);
    else if (msg.type === types.signal) onSignal(msg as unknown as SignalMessage);
    else if (msg.type === types.cancel) onCancel(msg as unknown as CancelMessage);
  };

  const abandon = (isGone: (peerId: PeerId) => boolean): void => {
    for (const r of [...requests.values()]) if (r.sent && !r.link && isGone(r.to)) end(r, { kind: 'timeout' }, false);
  };

  /**
   * Abandons requests to sessions that left presence or, once our own session id
   * changes, to every session. The Space roster is checked beside the room roster:
   * after a reconnect the welcome names a peer's new session before the Space roster does.
   * Presence changes on every speaking edge, which keeps both `spacePresence` and `selfId`, so those edges cost nothing.
   */
  const watchGone = (): (() => void) => {
    let last = readPresence();
    return subscribePresence(() => {
      const now = readPresence();
      const selfChanged = now.selfId !== last.selfId;
      if (now.spacePresence === last.spacePresence && !selfChanged) return;
      last = now;
      abandon((id) => selfChanged || !(now.peers.some((p) => p.id === id) || now.spacePresence.some((p) => p.peer.id === id && p.leftAt === undefined)));
    });
  };

  return {
    request(request) {
      const id = crypto.randomUUID();
      requests.set(id, { ...request, id, sent: false, settled: new Set() });
      startRequests();
      return id;
    },
    cancel(id) {
      const r = requests.get(id);
      if (!r) return;
      requests.delete(id);
      clearTimeout(r.timer);
      if (r.link) r.link.cancel();
      else abortPayloads(r);
      if (r.sent) sendCancel(r.to, id, 'cancelled');
      startRequests();
    },
    watch(subscribe) {
      const stopRoute = subscribe((msg) => {
        if (opts.active?.() === false) return;
        route(msg);
      });
      const stopGone = watchGone();
      return () => {
        stopRoute();
        stopGone();
      };
    },
    // One drain, after every end: a serve being withdrawn never takes the slot another frees.
    withdraw(reasonFor) {
      const started: ServeView<M>[] = [];
      for (const s of [...serves.values()]) {
        const view = { id: s.id, to: s.to, pool: s.pool, meta: s.meta };
        const reason = reasonFor(view);
        if (reason === null) continue;
        serves.delete(s.id);
        s.link?.cancel();
        sendCancel(s.to, s.id, reason);
        if (s.state === 'active') started.push(view);
      }
      drain();
      return started;
    },
    reset() {
      for (const r of requests.values()) {
        clearTimeout(r.timer);
        if (r.link) r.link.close();
        else abortPayloads(r);
        if (r.sent) sendCancel(r.to, r.id, 'cancelled');
      }
      requests.clear();
      for (const s of serves.values()) {
        s.link?.close();
        sendCancel(s.to, s.id, 'unavailable');
      }
      serves.clear();
    },
  };
}
