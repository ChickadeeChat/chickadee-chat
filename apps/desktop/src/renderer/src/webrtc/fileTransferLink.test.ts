// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReceiveLink, createSendLink, type PayloadSource, type RateLimitSource } from './fileTransferLink';
import { CHUNK_BYTES } from './fileTransferPolicy';
import { FakeDataChannel, installRtcFakes, lastPeerConnection } from './rtcFakes';
import type { ReceiverIo } from './transferQueue';

let restore: () => void;
beforeEach(() => { restore = installRtcFakes(); });
afterEach(() => { restore(); vi.restoreAllMocks(); });

function makeCallbacks() {
  return {
    onProgress: vi.fn<(bytes: number) => void>(),
    onDone: vi.fn<() => void>(),
    onError: vi.fn<(reason: string) => void>(),
    onPeerCancel: vi.fn<() => void>(),
    onPayload: vi.fn<(index: number, ok: boolean) => void>(),
  };
}

/** Drains microtasks AND any timer the pump is parked on; the whole send path is async. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(1);
}

/**
 * Single payload, the file-transfer shape, and the regression guard for it: a
 * sequence of one must stay byte-identical on the wire to what this sent before
 * sequences existed.
 */
function makeSendLink(bytes = 8) {
  return makeMultiSendLink([bytes]);
}

/** `null` in place of a size makes that payload's thunk resolve null, i.e. a skip. */
function makeMultiSendLink(sizes: (number | null)[]) {
  const cb = makeCallbacks();
  const link = createSendLink({
    transferId: 't1',
    payloads: sizes.map((size) => async () =>
      size === null ? null : new File([new Uint8Array(size)], 'clip.bin'),
    ),
    iceServers: [],
    sendSignal: vi.fn(),
    cb,
  });
  const pc = lastPeerConnection();
  return { link, cb, pc, dc: pc.channels[0] as FakeDataChannel };
}

function makeReceiveLink(sizes: number[]) {
  const cb = makeCallbacks();
  const writes: number[][] = sizes.map(() => []);
  const finished: number[] = [];
  const payloads = sizes.map((size, i) => ({
    size,
    io: {
      write: async (chunk: Uint8Array) => {
        writes[i].push(chunk.byteLength);
      },
      finish: async () => {
        finished.push(i);
      },
      abort: async () => {},
    } satisfies ReceiverIo,
  }));
  const link = createReceiveLink({
    transferId: 'r1',
    payloads,
    iceServers: [],
    sendSignal: vi.fn(),
    cb,
  });
  const pc = lastPeerConnection();
  const dc = new FakeDataChannel('r1');
  pc.ondatachannel?.({ channel: dc });
  dc.readyState = 'open';
  return { link, cb, pc, dc, writes, finished };
}

describe('createSendLink: control frames', () => {
  /**
   * The documented invariant: the sender's last send() only proves local
   * buffering, so a transfer completes on the receiver's ack, never before.
   */
  it('ignores ack-done until the sender has actually sent done', () => {
    const { cb, dc } = makeSendLink();
    dc.deliverControl({ t: 'ack-done' });
    expect(cb.onDone).not.toHaveBeenCalled();
  });

  it('reports a peer cancel', () => {
    const { cb, dc } = makeSendLink();
    dc.deliverControl({ t: 'cancel' });
    expect(cb.onPeerCancel).toHaveBeenCalledTimes(1);
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('surfaces a peer error with its reason', () => {
    const { cb, dc } = makeSendLink();
    dc.deliverControl({ t: 'error', reason: 'disk full' });
    expect(cb.onError).toHaveBeenCalledWith('disk full');
  });

  it('settles once: a cancel after an error does not fire a second callback', () => {
    const { cb, dc } = makeSendLink();
    dc.deliverControl({ t: 'error', reason: 'disk full' });
    dc.deliverControl({ t: 'cancel' });
    expect(cb.onError).toHaveBeenCalledTimes(1);
    expect(cb.onPeerCancel).not.toHaveBeenCalled();
  });

  it('ignores an unparseable frame rather than failing the transfer', () => {
    const { cb, dc } = makeSendLink();
    dc.deliver('not json at all');
    dc.deliver(JSON.stringify({ t: 'nonsense' }));
    expect(cb.onError).not.toHaveBeenCalled();
    expect(cb.onPeerCancel).not.toHaveBeenCalled();
  });

  it('treats the channel closing as a lost connection', () => {
    const { cb, dc } = makeSendLink();
    dc.onclose?.();
    expect(cb.onError).toHaveBeenCalledWith('Connection lost');
  });
});

describe('createSendLink: connection state', () => {
  it('fails immediately when the connection fails', () => {
    const { cb, pc } = makeSendLink();
    pc.setConnectionState('failed');
    expect(cb.onError).toHaveBeenCalledWith('Connection lost');
  });

  it('does not fail on a transient disconnect that recovers', () => {
    vi.useFakeTimers();
    const { cb, pc, dc } = makeSendLink();
    dc.open(); // clears the connect timeout, as a real handshake would
    pc.setConnectionState('disconnected');
    expect(cb.onError).not.toHaveBeenCalled();
    pc.setConnectionState('connected');
    vi.advanceTimersByTime(60_000);
    expect(cb.onError).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('fails once the disconnect grace window closes with it still down', () => {
    vi.useFakeTimers();
    const { cb, pc, dc } = makeSendLink();
    dc.open();
    pc.setConnectionState('disconnected');
    vi.advanceTimersByTime(11_000); // DISCONNECTED_GRACE_MS is 10s
    expect(cb.onError).toHaveBeenCalledWith('Connection lost');
    vi.useRealTimers();
  });

  /** The other timer on this link: nothing ever opened the channel. */
  it('gives up when the handshake never completes', () => {
    vi.useFakeTimers();
    const { cb } = makeSendLink();
    vi.advanceTimersByTime(31_000); // CONNECT_TIMEOUT_MS is 30s
    expect(cb.onError).toHaveBeenCalledWith('Could not connect');
    vi.useRealTimers();
  });
});

describe('createSendLink: flow control', () => {
  it('arms the low-water threshold so the SCTP buffer can wake the pump', () => {
    const { dc } = makeSendLink();
    expect(dc.bufferedAmountLowThreshold).toBeGreaterThan(0);
    expect(dc.binaryType).toBe('arraybuffer');
  });

  it('cancel() tells the peer over the open channel', () => {
    const { link, dc } = makeSendLink();
    dc.readyState = 'open';
    link.cancel();
    expect(dc.controls()).toContainEqual(expect.objectContaining({ t: 'cancel' }));
  });

  it('a control send that throws is swallowed: the peer state watch is the ground truth', () => {
    const { link, dc } = makeSendLink();
    dc.readyState = 'open';
    dc.throwOnSend = new Error('channel gone');
    expect(() => link.cancel()).not.toThrow();
  });

  it('sends nothing over a channel that is not open', () => {
    const { link, dc } = makeSendLink();
    dc.readyState = 'connecting';
    link.cancel();
    expect(dc.sent).toHaveLength(0);
  });
});

describe('createSendLink: teardown', () => {
  it('close() closes the peer connection', () => {
    const { link, pc } = makeSendLink();
    link.close();
    expect(pc.closed).toBe(true);
  });

  it('a state change after close does not fire callbacks', () => {
    const { link, cb, pc } = makeSendLink();
    link.close();
    cb.onError.mockClear();
    pc.setConnectionState('failed');
    expect(cb.onError).not.toHaveBeenCalled();
  });
});

/**
 * A link carries a SEQUENCE. The soundboard pulls up to 32 clips down one
 * connection, where it used to open one per clip: in a full room that was
 * 7 requesters x 25 clips of RTCPeerConnection churn on the possessor.
 */
describe('createSendLink: payload sequence', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  /** Lock-step is what keeps one queue alive and one clip in flight; without it the receiver cannot tell payloads apart. */
  it('does not start the next payload until the current one is acked', async () => {
    const { cb, dc } = makeMultiSendLink([8, 8]);
    dc.open();
    await flush();
    expect(dc.sent.filter((d) => typeof d !== 'string')).toHaveLength(1);
    expect(dc.controls()).toEqual([{ t: 'done' }]);
    expect(cb.onPayload).not.toHaveBeenCalled();

    dc.deliverControl({ t: 'ack-done' });
    await flush();
    expect(cb.onPayload).toHaveBeenCalledWith(0, true);
    expect(dc.sent.filter((d) => typeof d !== 'string')).toHaveLength(2);
  });

  it('finishes only after the LAST ack, not the first', async () => {
    const { cb, dc } = makeMultiSendLink([8, 8]);
    dc.open();
    await flush();
    dc.deliverControl({ t: 'ack-done' });
    await flush();
    expect(cb.onDone).not.toHaveBeenCalled();

    dc.deliverControl({ t: 'ack-done' });
    await flush();
    expect(cb.onDone).toHaveBeenCalledTimes(1);
    expect(cb.onPayload).toHaveBeenCalledWith(1, true);
  });

  /** The finish timer is armed per payload; N of them left uncleared would fail a finished link. */
  it('clears each payload timer, so a completed sequence never trips "Peer did not confirm"', async () => {
    const { cb, dc } = makeMultiSendLink([8, 8]);
    dc.open();
    await flush();
    dc.deliverControl({ t: 'ack-done' });
    await flush();
    dc.deliverControl({ t: 'ack-done' });
    await flush();
    expect(cb.onDone).toHaveBeenCalledTimes(1);
    // Payload 0's timer would still fire here if it had been left armed.
    await vi.advanceTimersByTimeAsync(45_000);
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('skips a payload whose bytes are gone and still sends the rest', async () => {
    const { cb, dc } = makeMultiSendLink([null, 8]);
    dc.open();
    await flush();
    expect(dc.controls()).toContainEqual({ t: 'skip' });
    expect(cb.onPayload).toHaveBeenCalledWith(0, false);
    expect(dc.sent.filter((d) => typeof d !== 'string')).toHaveLength(1);
  });

  /**
   * The pump PARKS awaiting ack-done, and every fatal path reaches it only
   * through onError, so without a wake there it would stay suspended forever.
   */
  it('wakes the parked pump when the connection fails mid-sequence', async () => {
    const { cb, pc, dc } = makeMultiSendLink([8, 8]);
    dc.open();
    await flush();
    const before = dc.sent.length;
    pc.setConnectionState('failed');
    await flush();
    expect(cb.onError).toHaveBeenCalledWith('Connection lost');
    expect(dc.sent).toHaveLength(before);
    expect(cb.onDone).not.toHaveBeenCalled();
  });

  it.fails('gives up on a receiver that pauses and never resumes', async () => {
    const { cb, dc } = makeMultiSendLink([4 * CHUNK_BYTES]);
    dc.open();
    dc.deliverControl({ t: 'pause' });
    await flush();
    expect(dc.sent).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(cb.onError).toHaveBeenCalled();
  });
});

describe('createReceiveLink: payload sequence', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.fails('a skip on the heels of a done settles no later payload as received', async () => {
    const cb = makeCallbacks();
    let landed!: () => void;
    const landing = new Promise<void>((resolve) => { landed = resolve; });
    const io = (finish: () => Promise<void>): ReceiverIo => ({ write: async () => {}, finish, abort: async () => {} });
    createReceiveLink({
      transferId: 'r1',
      payloads: [
        { size: 4, io: io(() => landing) },
        { size: 4, io: io(async () => {}) },
        { size: 4, io: io(async () => {}) },
      ],
      iceServers: [],
      sendSignal: vi.fn(),
      cb,
    });
    const dc = new FakeDataChannel('r1');
    lastPeerConnection().ondatachannel?.({ channel: dc });
    dc.readyState = 'open';
    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush(); // payload 0 is being finalized

    dc.deliverControl({ t: 'skip' });
    landed();
    await flush();

    expect(cb.onPayload).not.toHaveBeenCalledWith(1, true);
  });

  /** Misrouting bytes across a boundary is the corruption failure mode, so assert it directly. */
  it('routes each payload to its own io and acks per payload', async () => {
    const { cb, dc, writes, finished } = makeReceiveLink([4, 4]);
    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush();
    expect(writes[0]).toEqual([4]);
    expect(finished).toEqual([0]);
    expect(dc.controls()).toContainEqual({ t: 'ack-done' });
    expect(cb.onPayload).toHaveBeenCalledWith(0, true);
    expect(cb.onDone).not.toHaveBeenCalled();

    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush();
    expect(writes[0]).toEqual([4]);
    expect(writes[1]).toEqual([4]);
    expect(cb.onDone).toHaveBeenCalledTimes(1);
  });

  it('advances past a skipped payload without writing it', async () => {
    const { cb, dc, writes } = makeReceiveLink([4, 4]);
    dc.deliverControl({ t: 'skip' });
    await flush();
    expect(cb.onPayload).toHaveBeenCalledWith(0, false);
    expect(writes[0]).toEqual([]);

    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush();
    expect(writes[1]).toEqual([4]);
    expect(cb.onDone).toHaveBeenCalledTimes(1);
  });

  /**
   * The connection stays up while a sender goes quiet between payloads, so
   * nothing else would notice. Armed only in that gap: a general "no frames"
   * watchdog would false-fire the moment WE sent a pause.
   */
  it('gives up when the sender goes quiet between payloads', async () => {
    const { cb, dc } = makeReceiveLink([4, 4]);
    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(cb.onError).toHaveBeenCalledWith('Peer stalled');
  });

  /** The gap watchdog must not run DURING a payload, where a slow link or our own pause is normal. */
  it('does not stall a payload that is still arriving', async () => {
    const { cb, dc, finished } = makeReceiveLink([8, 4]);
    dc.deliver(new ArrayBuffer(4));
    await flush();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(cb.onError).not.toHaveBeenCalled();

    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush();
    expect(finished).toEqual([0]);
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('a mid-sequence error is terminal for the whole link', async () => {
    const { cb, dc } = makeReceiveLink([4, 4]);
    dc.deliverControl({ t: 'error', reason: 'disk full' });
    await flush();
    expect(cb.onError).toHaveBeenCalledWith('disk full');
    expect(cb.onDone).not.toHaveBeenCalled();
  });
});

describe('createSendLink: upload throttle', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function makeThrottledLink(bytes: number, throttle: (n: number) => Promise<void>) {
    const link = createSendLink({
      transferId: 't1',
      payloads: [async () => new File([new Uint8Array(bytes)], 'f.bin')],
      iceServers: [],
      sendSignal: vi.fn(),
      cb: makeCallbacks(),
      throttle,
    });
    return { link, dc: lastPeerConnection().channels[0] as FakeDataChannel };
  }

  it('awaits the throttle for every chunk, before that chunk goes out', async () => {
    const order: string[] = [];
    const { dc } = makeThrottledLink(CHUNK_BYTES + 1, async (n) => {
      order.push(`throttle ${n}`);
    });
    const send = dc.send.bind(dc);
    dc.send = (data) => {
      if (typeof data !== 'string') order.push(`send ${data.byteLength}`);
      send(data);
    };
    dc.open();
    await flush();
    expect(order).toEqual([`throttle ${CHUNK_BYTES}`, `send ${CHUNK_BYTES}`, 'throttle 1', 'send 1']);
  });

  it('sends nothing once the link is closed during a wait', async () => {
    let release: () => void = () => {};
    const throttle = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const { link, dc } = makeThrottledLink(8, throttle);
    dc.open();
    await flush();
    expect(throttle).toHaveBeenCalledTimes(1);
    link.close();
    release();
    await flush();
    expect(dc.sent.filter((d) => typeof d !== 'string')).toHaveLength(0);
  });
});

describe("the receiver's rate limit", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function fakeLimit(initial: number | null) {
    let value = initial;
    const listeners = new Set<() => void>();
    const source: RateLimitSource = {
      current: () => value,
      subscribe: (onChange) => {
        listeners.add(onChange);
        return () => {
          listeners.delete(onChange);
        };
      },
    };
    const set = (next: number | null): void => {
      value = next;
      for (const onChange of listeners) onChange();
    };
    return { source, set, listeners };
  }

  function makeLimitedReceiveLink(rateLimit: RateLimitSource) {
    const link = createReceiveLink({
      transferId: 'r1',
      payloads: [{ size: 4, io: { write: async () => {}, finish: async () => {}, abort: async () => {} } }],
      iceServers: [],
      sendSignal: vi.fn(),
      cb: makeCallbacks(),
      rateLimit,
    });
    const dc = new FakeDataChannel('r1');
    lastPeerConnection().ondatachannel?.({ channel: dc });
    return { link, dc };
  }

  const limits = (dc: FakeDataChannel) => dc.controls().filter((c) => c.t === 'limit');

  it('asks for its limit once the channel opens, then again only when it changes', () => {
    const limit = fakeLimit(3_125_000);
    const { dc } = makeLimitedReceiveLink(limit.source);
    expect(limits(dc)).toEqual([]);
    dc.open();
    limit.set(3_125_000);
    limit.set(1_250_000);
    limit.set(null);
    expect(limits(dc)).toEqual([
      { t: 'limit', bytesPerSec: 3_125_000 },
      { t: 'limit', bytesPerSec: 1_250_000 },
      { t: 'limit', bytesPerSec: null },
    ]);
  });

  it('says nothing while it has no limit, and stops listening once closed', () => {
    const limit = fakeLimit(null);
    const { link, dc } = makeLimitedReceiveLink(limit.source);
    dc.open();
    expect(limits(dc)).toEqual([]);
    link.close();
    expect(limit.listeners.size).toBe(0);
  });

  it('is paced by the sender at the limit the receiver asked for, until it is lifted', async () => {
    createSendLink({
      transferId: 't1',
      payloads: [async () => new File([new Uint8Array(CHUNK_BYTES * 8)], 'f.bin')],
      iceServers: [],
      sendSignal: vi.fn(),
      cb: makeCallbacks(),
    });
    const dc = lastPeerConnection().channels[0] as FakeDataChannel;
    const chunks = () => dc.sent.filter((d) => typeof d !== 'string').length;
    dc.open();
    dc.deliverControl({ t: 'limit', bytesPerSec: CHUNK_BYTES * 2 });
    // Two chunks a second, less the bucket's quarter-second of credit.
    await vi.advanceTimersByTimeAsync(1000);
    expect(chunks()).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(chunks()).toBe(4);
    dc.deliverControl({ t: 'limit', bytesPerSec: null });
    await vi.advanceTimersByTimeAsync(500);
    expect(chunks()).toBe(8);
  });
});

describe('createSendLink: a payload read on demand', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function makeSourceLink(source: () => Promise<PayloadSource | null>) {
    const cb = makeCallbacks();
    const link = createSendLink({ transferId: 't1', payloads: [source], iceServers: [], sendSignal: vi.fn(), cb });
    return { link, cb, pc: lastPeerConnection(), dc: lastPeerConnection().channels[0] as FakeDataChannel };
  }

  const fakeSource = (size: number) => {
    const close = vi.fn();
    const read = vi.fn(async (start: number, end: number) => new ArrayBuffer(end - start));
    return { source: { size, read, close } satisfies PayloadSource, read, close };
  };

  it('reads each chunk through the source and closes it once acked', async () => {
    const { source, read, close } = fakeSource(CHUNK_BYTES + 5);
    const { cb, dc } = makeSourceLink(async () => source);
    dc.open();
    await flush();
    expect(read.mock.calls).toEqual([[0, CHUNK_BYTES], [CHUNK_BYTES, CHUNK_BYTES + 5]]);
    expect(close).not.toHaveBeenCalled();
    dc.deliverControl({ t: 'ack-done' });
    await flush();
    expect(cb.onDone).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('fails a short read and still closes the source', async () => {
    const { close } = fakeSource(8);
    const source: PayloadSource = { size: 8, read: async () => new ArrayBuffer(3), close };
    const { cb, dc } = makeSourceLink(async () => source);
    dc.open();
    await flush();
    expect(cb.onError).toHaveBeenCalledWith('File changed or unreadable');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes a source that resolves after the link was torn down', async () => {
    const { source, close } = fakeSource(8);
    let resolve: (s: PayloadSource) => void = () => {};
    const { link, dc } = makeSourceLink(() => new Promise((r) => { resolve = r; }));
    dc.open();
    await flush();
    link.close();
    resolve(source);
    await flush();
    expect(close).toHaveBeenCalledTimes(1);
    expect(dc.sent.filter((d) => typeof d !== 'string')).toHaveLength(0);
  });

  it('closes a source when the link is torn down mid-payload', async () => {
    const { source, close } = fakeSource(8);
    const { link, dc } = makeSourceLink(async () => source);
    dc.open();
    await flush();
    link.close();
    await flush();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('createReceiveLink: a bounded payload', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('finishes with whatever arrived under the bound and reports those bytes', async () => {
    const cb = makeCallbacks();
    const written: number[] = [];
    createReceiveLink({
      transferId: 'r1',
      payloads: [{ size: 1000, upTo: true, io: { write: async (c) => { written.push(c.byteLength); }, finish: async () => {}, abort: async () => {} } }],
      iceServers: [],
      sendSignal: vi.fn(),
      cb,
    });
    const dc = new FakeDataChannel('r1');
    lastPeerConnection().ondatachannel?.({ channel: dc });
    dc.readyState = 'open';
    dc.deliver(new ArrayBuffer(12));
    dc.deliverControl({ t: 'done' });
    await flush();
    expect(written).toEqual([12]);
    expect(cb.onDone).toHaveBeenCalledTimes(1);
    expect(cb.onProgress).toHaveBeenLastCalledWith(12);
  });
});
