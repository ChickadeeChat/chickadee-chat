import { createPacer } from '../lib/tokenBucket';
import {
  CHUNK_BYTES,
  CONNECT_TIMEOUT_MS,
  FINISH_TIMEOUT_MS,
  SEND_LOW_WATER,
  parseControlMessage,
  shouldEmitProgress,
  shouldPauseSend,
  type ControlMessage,
} from './fileTransferPolicy';
import { createReceiveQueue, type ReceiverIo } from './transferQueue';

/**
 * One dedicated RTCPeerConnection + DataChannel per link: separate from the
 * media mesh's peerLink so a long transfer survives room switches and mesh
 * rebuilds, and reaches peers in other rooms. Roles are fixed (sender =
 * offerer, receiver = answerer), so unlike peerLink there is no perfect
 * negotiation and no glare to handle. Wire protocol: binary frames are payload
 * chunks in order; string frames are JSON ControlMessages. No ICE restart:
 * a dropped transfer fails fast and the user retries.
 *
 * A link carries a SEQUENCE of payloads, sent strictly in lock-step: the sender
 * starts payload k+1 only on payload k's `ack-done`. A file transfer passes a
 * sequence of one and is byte-identical on the wire to what this did before
 * sequences existed, which is what makes the multi-payload path safe for it.
 *
 * Lock-step is not politeness. It keeps exactly one receive queue alive and one
 * `.part` stream open, so transferQueue.ts needs no notion of sequences at all,
 * and it caps in-flight bytes at one payload rather than SEND_HIGH_WATER (8 MB)
 * per link. The soundboard pulls up to 32 clips over one link; without lock-step
 * three concurrent serve links would hold ~24 MB of SCTP buffer instead of ~1 MB.
 */

/** The payload half of a pull's `-signal` message (the pull adds to/requestId). */
export interface FileSignalPayload {
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface FileLinkCallbacks {
  /** Cumulative bytes across the whole sequence, sent (sender) / written to disk (receiver). Throttled to ~4/s. */
  onProgress: (bytes: number) => void;
  /** EVERY payload settled: the link is finished. Single-payload callers can ignore onPayload and read only this. */
  onDone: () => void;
  /** Any fatal path: connect/finish timeout, connection lost, disk/read error, peer error. Terminal for the whole link. */
  onError: (reason: string) => void;
  /** The peer cancelled ({t:'cancel'} over the channel). */
  onPeerCancel: () => void;
  /**
   * One payload settled. `ok: false` = the sender skipped it (its bytes were
   * gone), which is not fatal: the rest of the sequence still runs. A caller
   * that must settle every index accounts for the untried tail itself when
   * `onError`/`onPeerCancel` fires, since neither says how far the link got.
   */
  onPayload?: (index: number, ok: boolean) => void;
}

export interface FileLink {
  /** Feed an inbound `-signal` payload for this link (sdp or candidate). */
  handleSignal: (payload: FileSignalPayload) => Promise<void>;
  /** Local cancel: best-effort {t:'cancel'} to the peer, then silent teardown. */
  cancel: () => void;
  /** Silent teardown (terminal states, unmount). Idempotent; fires no callbacks. */
  close: () => void;
}

/** How long 'disconnected' may persist before the transfer is declared lost. */
const DISCONNECTED_GRACE_MS = 10_000;

interface LinkCore {
  pc: RTCPeerConnection;
  /** True once a terminal callback fired or teardown ran; gates every event. */
  isSettled: () => boolean;
  /** Mark settled without firing a callback (local cancel / teardown). */
  settle: () => void;
  fail: (reason: string) => void;
  sendControl: (msg: ControlMessage, dc: RTCDataChannel | null) => void;
  handleSignal: (payload: FileSignalPayload, onOffer?: () => Promise<void>) => Promise<void>;
  armConnectTimeout: () => void;
  clearConnectTimeout: () => void;
  setTimer: (ms: number, fn: () => void) => ReturnType<typeof setTimeout>;
  /** Required for any timer armed per payload: close() alone would leave N of them live at once. */
  clearTimer: (t: ReturnType<typeof setTimeout>) => void;
  close: () => void;
  onClosed: (fn: () => void) => void;
}

/** The plumbing both roles share: PC setup, ICE trickle + buffering, liveness watch, timers. */
function createLinkCore(
  iceServers: RTCIceServer[],
  sendSignal: (payload: FileSignalPayload) => void,
  onError: (reason: string) => void,
): LinkCore {
  const pc = new RTCPeerConnection({ iceServers });

  let settled = false;
  let closed = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const closedHooks: (() => void)[] = [];

  // Candidates that arrive before the remote description are buffered.
  let remoteSet = false;
  const pendingCandidates: RTCIceCandidateInit[] = [];

  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  let disconnectedTimer: ReturnType<typeof setTimeout> | null = null;

  function setTimer(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  }

  function settle(): void {
    settled = true;
  }

  function fail(reason: string): void {
    if (settled) return;
    settled = true;
    onError(reason);
  }

  function sendControl(msg: ControlMessage, dc: RTCDataChannel | null): void {
    try {
      if (dc && dc.readyState === 'open') dc.send(JSON.stringify(msg));
    } catch {
      // Best effort: the peer's own PC-state watch is the ground truth.
    }
  }

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) sendSignal({ candidate: candidate.toJSON() });
  };

  pc.onconnectionstatechange = () => {
    if (settled) return;
    const state = pc.connectionState;
    if (state === 'failed' || state === 'closed') {
      fail('Connection lost');
    } else if (state === 'disconnected') {
      disconnectedTimer ??= setTimer(DISCONNECTED_GRACE_MS, () => {
        disconnectedTimer = null;
        if (pc.connectionState === 'disconnected') fail('Connection lost');
      });
    } else if (state === 'connected' && disconnectedTimer) {
      clearTimeout(disconnectedTimer);
      timers.delete(disconnectedTimer);
      disconnectedTimer = null;
    }
  };

  async function handleSignal(payload: FileSignalPayload, onOffer?: () => Promise<void>): Promise<void> {
    if (closed) return;
    try {
      if (payload.candidate) {
        if (remoteSet) await pc.addIceCandidate(payload.candidate);
        else pendingCandidates.push(payload.candidate);
        return;
      }
      if (!payload.sdp) return;
      await pc.setRemoteDescription(payload.sdp);
      remoteSet = true;
      for (const candidate of pendingCandidates.splice(0)) {
        try {
          await pc.addIceCandidate(candidate);
        } catch {
          // Stale candidates are harmless; the pair that works will connect.
        }
      }
      if (payload.sdp.type === 'offer') await onOffer?.();
    } catch (err) {
      console.error('[fileTransferLink] handleSignal failed', err);
      fail('Could not connect');
    }
  }

  return {
    pc,
    isSettled: () => settled,
    settle,
    fail,
    sendControl,
    handleSignal,
    armConnectTimeout(): void {
      connectTimer = setTimer(CONNECT_TIMEOUT_MS, () => fail('Could not connect'));
    },
    clearConnectTimeout(): void {
      if (connectTimer) {
        clearTimeout(connectTimer);
        timers.delete(connectTimer);
        connectTimer = null;
      }
    },
    setTimer,
    clearTimer(t: ReturnType<typeof setTimeout>): void {
      clearTimeout(t);
      timers.delete(t);
    },
    onClosed(fn: () => void): void {
      closedHooks.push(fn);
    },
    close(): void {
      if (closed) return;
      closed = true;
      settled = true;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.ondatachannel = null;
      pc.close();
      for (const fn of closedHooks) fn();
    },
  };
}

/** A receiver's own pace for its links, in bytes per second (null = none), and a way to hear it change. */
export interface RateLimitSource {
  current: () => number | null;
  subscribe: (onChange: () => void) => () => void;
}

/** A payload read on demand, for bytes that live in main rather than in a Blob. */
export interface PayloadSource {
  size: number;
  read: (start: number, end: number) => Promise<ArrayBuffer>;
  /** Called once the payload is finished with, however it ended. */
  close?: () => void;
}

function closeSource(source: Blob | PayloadSource | null): void {
  if (source && !(source instanceof Blob)) source.close?.();
}

export interface SendLinkOptions {
  transferId: string;
  /**
   * Sent in order down one channel. Lazy so only one payload is ever resident:
   * the soundboard's 32 clips resolved up front would be ~8 MB of renderer
   * memory per link. A thunk resolving null (or throwing) skips that payload
   * instead of failing the link: the bytes went away, the rest still work.
   */
  payloads: (() => Promise<Blob | PayloadSource | null>)[];
  iceServers: RTCIceServer[];
  sendSignal: (payload: FileSignalPayload) => void;
  cb: FileLinkCallbacks;
  /** Awaited before each chunk goes out; the upload cap lives behind it. */
  throttle?: (bytes: number) => Promise<void>;
}

/** Sender side: creates the DataChannel, offers, then pumps payload chunks with backpressure. */
export function createSendLink(opts: SendLinkOptions): FileLink {
  const { payloads, sendSignal, cb, throttle } = opts;

  // One shared wake-up for everything that can unblock the pump: the SCTP
  // buffer draining, the receiver's resume or ack, or teardown.
  let wake: (() => void) | null = null;
  const wakeUp = (): void => {
    wake?.();
    wake = null;
  };
  const waitForWake = (): Promise<void> =>
    new Promise((resolve) => {
      wake = resolve;
    });

  // The pump PARKS awaiting ack-done, and every fatal path funnels through
  // fail() -> onError without touching the channel, so without this wake, a
  // connect timeout or a lost connection would leave the pump suspended forever.
  const core = createLinkCore(opts.iceServers, sendSignal, (reason) => {
    wakeUp();
    cb.onError(reason);
  });
  const { pc } = core;

  // Label is a debugging aid only: the whole PC belongs to this one link.
  const dc = pc.createDataChannel(opts.transferId);
  dc.binaryType = 'arraybuffer';
  dc.bufferedAmountLowThreshold = SEND_LOW_WATER;

  let peerPaused = false;
  let doneSent = false;
  let acked = false;
  // The receiver's limit is only enforceable here: its own brake, pause, lets
  // megabytes through at full speed per cycle.
  let peerLimit: number | null = null;
  const pacePeer = createPacer(() => peerLimit);

  dc.onbufferedamountlow = wakeUp;

  dc.onmessage = ({ data }) => {
    const msg = parseControlMessage(data);
    if (!msg || core.isSettled()) return;
    switch (msg.t) {
      case 'pause':
        peerPaused = true;
        break;
      case 'resume':
        peerPaused = false;
        wakeUp();
        break;
      case 'ack-done':
        // Advances the pump rather than settling: the sequence may have more to
        // send, and only the pump knows whether this was the last payload.
        if (doneSent) {
          acked = true;
          wakeUp();
        }
        break;
      case 'cancel':
        core.settle();
        wakeUp();
        cb.onPeerCancel();
        break;
      case 'limit':
        peerLimit = msg.bytesPerSec;
        break;
      case 'error':
        core.fail(msg.reason);
        wakeUp();
        break;
      default:
        break;
    }
  };

  dc.onclose = () => {
    wakeUp();
    core.fail('Connection lost');
  };

  let sentBefore = 0;
  let lastTs = 0;
  let lastBytes = 0;

  /** One payload's chunks plus its done/ack-done handshake. False = the link is finished. */
  async function sendPayload(source: Blob | PayloadSource): Promise<boolean> {
    const read =
      source instanceof Blob ? (start: number, end: number) => source.slice(start, end).arrayBuffer() : source.read;
    let offset = 0;
    while (offset < source.size) {
      if (core.isSettled()) return false;
      if (shouldPauseSend(dc.bufferedAmount) || peerPaused) {
        // A receiver that paused owes a resume; without one it would hold this serve for good.
        const stall = peerPaused ? core.setTimer(FINISH_TIMEOUT_MS, () => core.fail('Peer stalled')) : null;
        await waitForWake();
        if (stall) core.clearTimer(stall);
        continue;
      }
      const end = Math.min(offset + CHUNK_BYTES, source.size);
      let buf: ArrayBuffer;
      try {
        buf = await read(offset, end);
      } catch {
        core.fail('File changed or unreadable');
        return false;
      }
      if (buf.byteLength !== end - offset) {
        core.fail('File changed or unreadable');
        return false;
      }
      if (peerLimit !== null) await pacePeer(buf.byteLength);
      if (throttle) await throttle(buf.byteLength);
      if (core.isSettled()) return false;
      try {
        dc.send(buf);
      } catch {
        core.fail('Connection lost');
        return false;
      }
      offset = end;
      const now = Date.now();
      const sent = sentBefore + offset;
      // Totals are running rather than final: the sequence's full size is
      // unknown here (payloads are lazy), and shouldEmitProgress only reads the
      // total to force one emit on completion, which per payload is what we want.
      if (shouldEmitProgress(lastTs, now, lastBytes, sent, sentBefore + source.size)) {
        lastTs = now;
        lastBytes = sent;
        cb.onProgress(sent);
      }
    }
    if (core.isSettled()) return false;
    // All bytes are buffered locally; only the receiver's ack proves delivery.
    doneSent = true;
    acked = false;
    core.sendControl({ t: 'done' }, dc);
    // Cleared on the ack: armed per payload, N live timers would fire the first
    // payload's 'Peer did not confirm' while a later one is still streaming.
    const finishTimer = core.setTimer(FINISH_TIMEOUT_MS, () => core.fail('Peer did not confirm'));
    while (!acked && !core.isSettled()) await waitForWake();
    core.clearTimer(finishTimer);
    doneSent = false;
    if (core.isSettled()) return false;
    sentBefore += source.size;
    return true;
  }

  async function pump(): Promise<void> {
    for (let index = 0; index < payloads.length; index += 1) {
      if (core.isSettled()) return;
      let source: Blob | PayloadSource | null = null;
      try {
        source = await payloads[index]();
      } catch {
        source = null;
      }
      if (core.isSettled()) {
        closeSource(source);
        return;
      }
      if (!source) {
        // Never silent to the receiver: it settles one payload per index and
        // would otherwise wait out its gap watchdog on bytes that aren't coming.
        core.sendControl({ t: 'skip' }, dc);
        cb.onPayload?.(index, false);
        continue;
      }
      let sent: boolean;
      try {
        sent = await sendPayload(source);
      } finally {
        closeSource(source);
      }
      if (!sent) return;
      cb.onPayload?.(index, true);
    }
    if (core.isSettled()) return;
    core.settle();
    cb.onDone();
  }

  dc.onopen = () => {
    core.clearConnectTimeout();
    void pump();
  };

  core.armConnectTimeout();
  core.onClosed(() => {
    dc.onopen = null;
    dc.onmessage = null;
    dc.onclose = null;
    dc.onbufferedamountlow = null;
    wakeUp();
  });

  // Fixed offerer role: create the offer as soon as the channel exists.
  void (async () => {
    try {
      await pc.setLocalDescription(await pc.createOffer());
      if (pc.localDescription) sendSignal({ sdp: pc.localDescription });
    } catch (err) {
      console.error('[fileTransferLink] offer failed', err);
      core.fail('Could not connect');
    }
  })();

  return {
    handleSignal: (payload) => core.handleSignal(payload),
    cancel(): void {
      core.sendControl({ t: 'cancel' }, dc);
      core.close();
    },
    close: core.close,
  };
}

export interface ReceiveLinkOptions {
  transferId: string;
  /**
   * Expected in this order down one channel, index-aligned with the sender's.
   * Never empty: every call site derives it from a non-empty request. `upTo`
   * makes `size` a bound rather than the exact count, for a payload whose
   * length only the sender knows.
   */
  payloads: { size: number; io: ReceiverIo; upTo?: true }[];
  iceServers: RTCIceServer[];
  sendSignal: (payload: FileSignalPayload) => void;
  cb: FileLinkCallbacks;
  /** A pace to ask the sender for, sent once the channel opens and again on every change. */
  rateLimit?: RateLimitSource;
}

/** Receiver side: answers the offer, streams inbound chunks to disk via one receive queue per payload. */
export function createReceiveLink(opts: ReceiveLinkOptions): FileLink {
  const { payloads, sendSignal, cb } = opts;
  const core = createLinkCore(opts.iceServers, sendSignal, cb.onError);
  const { pc } = core;

  let dc: RTCDataChannel | null = null;
  let index = 0;
  let receivedBefore = 0;
  let gapTimer: ReturnType<typeof setTimeout> | null = null;
  // The sender starts unlimited, so there is nothing to send until a limit exists.
  let sentLimit: number | null = null;

  function sendLimit(): void {
    const limit = opts.rateLimit?.current() ?? null;
    if (limit === sentLimit || core.isSettled() || dc?.readyState !== 'open') return;
    sentLimit = limit;
    core.sendControl({ t: 'limit', bytesPerSec: limit }, dc);
  }

  // One queue per payload rather than one reusable queue: createReceiveQueue is
  // terminal after onComplete and treats a byte past its declared size as a
  // protocol violation, both of which stay CORRECT per payload. Lock-step means
  // only ever one is alive, so it needs no notion of sequences.
  function makeQueue(i: number): ReturnType<typeof createReceiveQueue> {
    const { size, io, upTo } = payloads[i];
    let lastTs = 0;
    let lastBytes = 0;
    let written = 0;
    return createReceiveQueue(size, io, {
      onFlowControl: (action) => core.sendControl({ t: action }, dc),
      onProgress: (bytes) => {
        written = bytes;
        const now = Date.now();
        if (shouldEmitProgress(lastTs, now, lastBytes, bytes, size)) {
          lastTs = now;
          lastBytes = bytes;
          cb.onProgress(receivedBefore + bytes);
        }
      },
      onComplete: () => {
        if (core.isSettled()) return;
        core.sendControl({ t: 'ack-done' }, dc);
        receivedBefore += written;
        advance(true);
      },
      onError: (reason) => {
        core.sendControl({ t: 'error', reason }, dc);
        core.fail(reason);
      },
    }, !upTo);
  }

  let queue = makeQueue(0);

  function advance(ok: boolean): void {
    cb.onPayload?.(index, ok);
    index += 1;
    if (index >= payloads.length) {
      core.settle();
      cb.onDone();
      return;
    }
    queue = makeQueue(index);
    // Armed ONLY between payloads, where the queue has just drained to zero and
    // emitted resume, so a live sender always clears it; a general "no frames"
    // watchdog would false-fire the moment WE sent a pause. A stall inside a
    // payload is the pull's watchdog's, which counts disk progress instead.
    gapTimer = core.setTimer(FINISH_TIMEOUT_MS, () => core.fail('Peer stalled'));
  }

  pc.ondatachannel = ({ channel }) => {
    dc = channel;
    dc.binaryType = 'arraybuffer';
    core.clearConnectTimeout();
    dc.onopen = sendLimit;
    sendLimit();
    dc.onmessage = ({ data }) => {
      if (core.isSettled()) return;
      if (gapTimer) {
        core.clearTimer(gapTimer);
        gapTimer = null;
      }
      if (typeof data !== 'string') {
        queue.push(data as ArrayBuffer);
        return;
      }
      const msg = parseControlMessage(data);
      if (!msg) return;
      switch (msg.t) {
        case 'done':
          queue.markDone();
          break;
        case 'skip':
          void queue.abort();
          advance(false);
          break;
        case 'cancel':
          core.settle();
          void queue.abort();
          cb.onPeerCancel();
          break;
        case 'error':
          core.fail(msg.reason);
          void queue.abort();
          break;
        default:
          break; // pause/resume/limit are sender-bound
      }
    };
    dc.onclose = () => {
      if (core.isSettled()) return;
      core.fail('Connection lost');
      void queue.abort();
    };
  };

  core.armConnectTimeout();
  const unsubscribeLimit = opts.rateLimit?.subscribe(sendLimit);
  core.onClosed(() => {
    unsubscribeLimit?.();
    if (dc) {
      dc.onopen = null;
      dc.onmessage = null;
      dc.onclose = null;
    }
    // Idempotent: settles the queue and deletes the .part unless it completed.
    void queue.abort();
  });

  return {
    handleSignal: (payload) =>
      core.handleSignal(payload, async () => {
        await pc.setLocalDescription(await pc.createAnswer());
        if (pc.localDescription) sendSignal({ sdp: pc.localDescription });
      }),
    cancel(): void {
      core.sendControl({ t: 'cancel' }, dc);
      core.close();
    },
    close: core.close,
  };
}
