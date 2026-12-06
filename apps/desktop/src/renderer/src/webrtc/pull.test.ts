// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@chickadee/shared';
import { readPresence, resetPresence, writePresence } from '../lib/presence';
import type { SeenSpacePresence } from '../lib/peerBoxes';
import { openSignal } from '../lib/spaceCipher';
import { createPull, serveFromCache, type PullOptions, type ServeStart } from './pull';
import { FakeDataChannel, FakePeerConnection, installRtcFakes } from './rtcFakes';
import type { ReceiverIo } from './transferQueue';

// Sealing is proved in spaceCipher.test.ts: here a box is the payload's JSON, junk opens to null, and a test may hold opens back.
const cipher = vi.hoisted(() => ({ held: null as (() => void)[] | null, denied: new Set<string>() }));
vi.mock('../lib/spaceCipher', () => ({
  allowsDirectLink: (id: string) => !cipher.denied.has(id),
  sealSignal: (_to: string, _type: string, _requestId: string | null, payload: object, send: (box: string) => void) => send(JSON.stringify(payload)),
  openSignal: vi.fn((_from: string, _type: string, _requestId: string | null, box: string, deliver: (payload: object | null) => void) => {
    const run = (): void => {
      try {
        deliver(JSON.parse(box) as object);
      } catch {
        deliver(null);
      }
    };
    if (cipher.held) cipher.held.push(run);
    else run();
  }),
}));

let restore: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  restore = installRtcFakes();
  cipher.held = null;
  cipher.denied.clear();
  resetPresence();
  vi.mocked(openSignal).mockClear();
});
const stops: (() => void)[] = [];
afterEach(() => {
  // A leftover watch would react to the next test's presence writes.
  for (const stop of stops.splice(0)) stop();
  restore();
  vi.useRealTimers();
});

const IDLE_MS = 45_000;

const blobPayload = async (): Promise<Blob> => new Blob([new Uint8Array(4)]);
const served = (): ServeStart => ({ payloads: [blobPayload] });

function setup(overrides: Partial<PullOptions<'chat-image'>> = {}) {
  const sent: Record<string, unknown>[] = [];
  const pull = createPull<'chat-image'>({
    family: 'chat-image',
    send: (m) => sent.push(m as unknown as Record<string, unknown>),
    iceServers: () => [],
    idleTimeoutMs: IDLE_MS,
    pools: { default: { concurrency: 1, maxQueued: 1 } },
    onRequest: () => ({ start: served }),
    ...overrides,
  });
  const listeners = new Set<(message: ServerMessage) => void>();
  const subscribe = (listener: (message: ServerMessage) => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const stop = pull.watch(subscribe);
  stops.push(stop);
  const deliver = (from: string, msg: Record<string, unknown>): void => {
    for (const listener of [...listeners]) listener({ from, ...msg } as unknown as ServerMessage);
  };
  const cancels = (requestId: string) =>
    sent.filter((m) => m.type === 'chat-image-fetch-cancel' && m.requestId === requestId);
  const asked = () => sent.filter((m) => m.type === 'chat-image-fetch-request').map((m) => m.requestId);
  return { pull, sent, deliver, cancels, asked, stop, subscribe };
}

function fakeIo() {
  return {
    write: vi.fn(async () => {}),
    finish: vi.fn(async () => {}),
    abort: vi.fn(async () => {}),
  } satisfies ReceiverIo;
}

function ask(pull: ReturnType<typeof setup>['pull'], to = 'host', sizes = [4, 4]) {
  const ios = sizes.map(() => fakeIo());
  const on = { payload: vi.fn(), done: vi.fn(), fail: vi.fn() };
  const id = pull.request({
    to,
    body: { hashes: sizes.map((_, i) => `h${i}`) },
    payloads: sizes.map((size, i) => ({ size, io: ios[i] })),
    on,
  });
  return { id, ios, on };
}

const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(1);
};

const offer = (requestId: string, sdp = 'x') => ({
  type: 'chat-image-fetch-signal',
  requestId,
  box: JSON.stringify({ sdp: { type: 'offer', sdp } }),
});
const answer = (requestId: string, sdp = 'x') => ({
  type: 'chat-image-fetch-signal',
  requestId,
  box: JSON.stringify({ sdp: { type: 'answer', sdp } }),
});
const requestMsg = (requestId: string) => ({ type: 'chat-image-fetch-request', requestId, hashes: ['h0'] });
const cancelMsg = (requestId: string, reason = 'cancelled') => ({ type: 'chat-image-fetch-cancel', requestId, reason });

/** Answers the host's offer, then opens the channel the host would have created. */
async function connect(deliver: ReturnType<typeof setup>['deliver'], from: string, id: string) {
  deliver(from, offer(id));
  await flush();
  const pc = FakePeerConnection.instances.at(-1) as FakePeerConnection;
  const dc = new FakeDataChannel(id);
  pc.ondatachannel?.({ channel: dc });
  dc.readyState = 'open';
  return { pc, dc };
}

describe('pull: the link gate', () => {
  it('declines a request from a rejected peer without asking the family', () => {
    const onRequest = vi.fn(() => ({ start: served }));
    cipher.denied.add('rogue');
    const { deliver, cancels } = setup({ onRequest });
    deliver('rogue', requestMsg('r1'));
    expect(onRequest).not.toHaveBeenCalled();
    expect(cancels('r1')).toEqual([{ type: 'chat-image-fetch-cancel', to: 'rogue', requestId: 'r1', reason: 'denied' }]);

    deliver('friend', requestMsg('r2'));
    expect(onRequest).toHaveBeenCalledTimes(1);
  });

  it('never sends a request to a rejected peer, and ends it declined denied once the caller has its id', async () => {
    cipher.denied.add('rogue');
    const { pull, sent } = setup();
    const { on, ios } = ask(pull, 'rogue');
    expect(sent).toEqual([]);
    expect(on.fail).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(on.fail).toHaveBeenCalledWith({ kind: 'declined', reason: 'denied' }, [0, 1]);
    for (const io of ios) expect(io.abort).toHaveBeenCalled();
  });
});

describe('pull: routing', () => {
  it("ignores another family's messages", () => {
    const onRequest = vi.fn(() => ({ start: served }));
    const { deliver, sent } = setup({ onRequest });
    deliver('p1', { type: 'soundboard-fetch-request', requestId: 'r1', hashes: ['h0'] });
    expect(onRequest).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('drops a message while inactive, unanswered, and handles the next once active again', () => {
    let on = false;
    const onRequest = vi.fn(() => ({ start: served }));
    const { deliver, sent } = setup({ active: () => on, onRequest });
    deliver('p1', requestMsg('r1'));
    expect(onRequest).not.toHaveBeenCalled();
    expect(sent).toEqual([]);

    on = true;
    deliver('p1', requestMsg('r2'));
    expect(onRequest).toHaveBeenCalledTimes(1);
  });

  it('routes nothing after the stop function, and can be watched again', () => {
    const onRequest = vi.fn(() => ({ start: served }));
    const { pull, deliver, stop, subscribe } = setup({ onRequest });
    stop();
    deliver('p1', requestMsg('r1'));
    expect(onRequest).not.toHaveBeenCalled();

    stops.push(pull.watch(subscribe));
    deliver('p1', requestMsg('r2'));
    expect(onRequest).toHaveBeenCalledTimes(1);
  });
});

describe('pull: gone sessions', () => {
  const seen = (id: string, leftAt?: number) => ({ peer: { id, userId: `u-${id}` }, roomId: null, leftAt }) as unknown as SeenSpacePresence;
  const roster = (spacePresence: SeenSpacePresence[], peers: { id: string }[] = []) =>
    writePresence((prev) => ({ ...prev, spacePresence, peers }) as typeof prev);

  it('ends a sent request without a link as a timeout, tells no one, and lets the next one go out', () => {
    roster([seen('a'), seen('b')]);
    const { pull, sent, cancels, asked } = setup({ requestConcurrency: 1 });
    const a = ask(pull, 'a');
    const b = ask(pull, 'b');
    expect(asked()).toEqual([a.id]);

    roster([seen('b')]);
    expect(a.on.fail).toHaveBeenCalledWith({ kind: 'timeout' }, [0, 1]);
    for (const io of a.ios) expect(io.abort).toHaveBeenCalled();
    expect(cancels(a.id)).toEqual([]);
    expect(asked()).toEqual([a.id, b.id]);
    expect(sent.filter((m) => m.type === 'chat-image-fetch-cancel')).toEqual([]);
  });

  it('treats a session with leftAt set as gone', () => {
    roster([seen('a')]);
    const { pull } = setup();
    const a = ask(pull, 'a');
    roster([seen('a', 1)]);
    expect(a.on.fail).toHaveBeenCalledWith({ kind: 'timeout' }, [0, 1]);
  });

  it('ends every unlinked request when our own session id changes', () => {
    roster([seen('a'), seen('b')]);
    const { pull } = setup();
    const a = ask(pull, 'a');
    writePresence((prev) => ({ ...prev, selfId: 'new-self' }));
    expect(a.on.fail).toHaveBeenCalledWith({ kind: 'timeout' }, [0, 1]);
  });

  it('leaves alone a request not yet sent and one whose link exists', async () => {
    roster([seen('a'), seen('b')]);
    const { pull, deliver } = setup({ requestConcurrency: 1 });
    const a = ask(pull, 'a');
    const b = ask(pull, 'b');
    deliver('a', offer(a.id));
    await flush();

    roster([]);
    expect(a.on.fail).not.toHaveBeenCalled();
    expect(b.on.fail).not.toHaveBeenCalled();
  });

  it('ends nothing on a speaking edge', () => {
    roster([seen('a')]);
    const { pull } = setup();
    const a = ask(pull, 'a');
    writePresence((prev) => ({ ...prev, peers: [...prev.peers] }));
    expect(readPresence().spacePresence).toHaveLength(1);
    expect(a.on.fail).not.toHaveBeenCalled();
  });

  it('does not count a peer found in the room but not yet in the Space roster as gone', () => {
    roster([seen('b')]);
    const { pull } = setup();
    const a = ask(pull, 'a');
    roster([seen('b'), seen('c')], [{ id: 'a' }]);
    expect(a.on.fail).not.toHaveBeenCalled();
  });
});

describe('pull: the requester', () => {
  it('asks once, and opens one link on the first signal from the peer it asked', async () => {
    const { pull, sent, deliver } = setup();
    const { id } = ask(pull);
    expect(sent).toEqual([{ type: 'chat-image-fetch-request', to: 'host', requestId: id, hashes: ['h0', 'h1'] }]);

    deliver('stranger', offer(id, 'spoof'));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(0);

    deliver('host', offer(id));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
    const last = sent.at(-1) as { box: string };
    expect(last).toMatchObject({ type: 'chat-image-fetch-signal', to: 'host', requestId: id });
    expect(JSON.parse(last.box)).toMatchObject({ sdp: { type: 'answer' } });
    expect(last).not.toHaveProperty('sdp');
  });

  it('takes a cancel only from the peer it asked, and drops what it had set up for the bytes', () => {
    const { pull, deliver } = setup();
    const { id, on, ios } = ask(pull);
    deliver('stranger', cancelMsg(id, 'busy'));
    expect(on.fail).not.toHaveBeenCalled();

    deliver('host', cancelMsg(id, 'busy'));
    expect(on.fail).toHaveBeenCalledWith({ kind: 'declined', reason: 'busy' }, [0, 1]);
    for (const io of ios) expect(io.abort).toHaveBeenCalled();
  });

  it('settles exactly once, reporting only what did not land, and tells the peer it gave up', async () => {
    const { pull, deliver, cancels } = setup();
    const { id, on } = ask(pull);
    const { dc } = await connect(deliver, 'host', id);
    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush();
    expect(on.payload).toHaveBeenCalledWith(0, true);

    dc.deliverControl({ t: 'error', reason: 'disk full' });
    await flush();
    expect(on.fail).toHaveBeenCalledWith({ kind: 'error', reason: 'disk full' }, [1]);
    expect(cancels(id)).toEqual([{ type: 'chat-image-fetch-cancel', to: 'host', requestId: id, reason: 'cancelled' }]);

    deliver('host', cancelMsg(id));
    expect(on.fail).toHaveBeenCalledTimes(1);
    expect(on.done).not.toHaveBeenCalled();
  });

  it('finishes when every payload has landed', async () => {
    const { pull, deliver } = setup();
    const { id, on, ios } = ask(pull);
    const { dc } = await connect(deliver, 'host', id);
    for (const _ of ios) {
      dc.deliver(new ArrayBuffer(4));
      dc.deliverControl({ t: 'done' });
      await flush();
    }
    expect(on.payload.mock.calls).toEqual([
      [0, true],
      [1, true],
    ]);
    expect(on.done).toHaveBeenCalledTimes(1);
    expect(on.fail).not.toHaveBeenCalled();
  });

  it('gives up on a peer that never answers, and says so', async () => {
    const { pull, cancels } = setup();
    const { id, on, ios } = ask(pull);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 10);
    expect(on.fail).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(20);
    expect(on.fail).toHaveBeenCalledWith({ kind: 'timeout' }, [0, 1]);
    expect(cancels(id)).toEqual([{ type: 'chat-image-fetch-cancel', to: 'host', requestId: id, reason: 'cancelled' }]);
    for (const io of ios) expect(io.abort).toHaveBeenCalled();
  });

  /** A request can wait in a busy host's queue for most of the window; the answer is what proves the host alive. */
  it('counts an answer and then progress as life: answered at 44 s, first byte at 50 s, survives', async () => {
    const { pull, deliver } = setup();
    const { id, on } = ask(pull, 'host', [8]);
    await vi.advanceTimersByTimeAsync(44_000);
    deliver('host', offer(id));
    await vi.advanceTimersByTimeAsync(6_000);

    const pc = FakePeerConnection.instances.at(-1) as FakePeerConnection;
    const dc = new FakeDataChannel(id);
    pc.ondatachannel?.({ channel: dc });
    dc.readyState = 'open';
    dc.deliver(new ArrayBuffer(4));
    await flush();

    await vi.advanceTimersByTimeAsync(IDLE_MS - 2_000);
    expect(on.fail).not.toHaveBeenCalled();
    // Connected, half-sent, and silent: nothing but this watchdog notices.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(on.fail).toHaveBeenCalledWith({ kind: 'timeout' }, [0]);
  });

  it('cancels out loud over the channel and signaling, and calls nothing back', async () => {
    const { pull, deliver, cancels } = setup();
    const { id, on } = ask(pull, 'host', [4]);
    const { pc, dc } = await connect(deliver, 'host', id);

    pull.cancel(id);
    expect(dc.controls()).toContainEqual({ t: 'cancel' });
    expect(cancels(id)).toEqual([{ type: 'chat-image-fetch-cancel', to: 'host', requestId: id, reason: 'cancelled' }]);
    expect(pc.closed).toBe(true);

    pull.cancel(id);
    await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
    expect(cancels(id)).toHaveLength(1);
    expect(on.fail).not.toHaveBeenCalled();
    expect(on.done).not.toHaveBeenCalled();
  });

  it('asks at most requestConcurrency distinct peers at once, starting the next as one settles', () => {
    const { pull, deliver, asked } = setup({ requestConcurrency: 2 });
    const a1 = ask(pull, 'a');
    const a2 = ask(pull, 'a');
    const b = ask(pull, 'b');
    const c = ask(pull, 'c');
    expect(asked()).toEqual([a1.id, b.id]);

    deliver('a', cancelMsg(a1.id, 'busy'));
    expect(asked()).toEqual([a1.id, b.id, a2.id]);

    deliver('b', cancelMsg(b.id, 'busy'));
    expect(asked()).toEqual([a1.id, b.id, a2.id, c.id]);
  });

  it('lets a done callback start the next request', async () => {
    const { pull, deliver, asked } = setup({ requestConcurrency: 1 });
    let next = '';
    const first = pull.request({
      to: 'host',
      body: { hashes: ['h0'] },
      payloads: [{ size: 4, io: fakeIo() }],
      on: {
        done: () => {
          next = pull.request({ to: 'host', body: { hashes: ['h1'] }, payloads: [{ size: 4, io: fakeIo() }] });
        },
      },
    });
    const { dc } = await connect(deliver, 'host', first);
    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush();
    expect(asked()).toEqual([first, next]);
  });
});

describe('pull: the serving side', () => {
  it('answers a request it declines, once, with no connection', () => {
    const { deliver, sent } = setup({ onRequest: () => ({ decline: 'denied' }) });
    deliver('peer', requestMsg('r1'));
    expect(sent).toEqual([{ type: 'chat-image-fetch-cancel', to: 'peer', requestId: 'r1', reason: 'denied' }]);
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it('opens the link of a synchronous start in the same tick, and offers to the peer that asked', async () => {
    const { deliver, sent } = setup();
    deliver('peer', requestMsg('r1'));
    expect(FakePeerConnection.instances).toHaveLength(1);
    await flush();
    expect(sent).toContainEqual({
      type: 'chat-image-fetch-signal',
      to: 'peer',
      requestId: 'r1',
      box: JSON.stringify({ sdp: { type: 'offer', sdp: 'fake-offer' } }),
    });
  });

  it('says busy only once every slot and every queue place is taken', () => {
    const { deliver, cancels } = setup();
    deliver('p1', requestMsg('r1'));
    deliver('p2', requestMsg('r2'));
    deliver('p3', requestMsg('r3'));
    expect(cancels('r1')).toEqual([]);
    expect(cancels('r2')).toEqual([]);
    expect(cancels('r3')).toEqual([{ type: 'chat-image-fetch-cancel', to: 'p3', requestId: 'r3', reason: 'busy' }]);
    expect(FakePeerConnection.instances).toHaveLength(1);
  });

  it('admits into a free slot even with no queue at all', () => {
    const { deliver, cancels } = setup({ pools: { default: { concurrency: 2, maxQueued: 0 } } });
    deliver('p1', requestMsg('r1'));
    deliver('p2', requestMsg('r2'));
    deliver('p3', requestMsg('r3'));
    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(cancels('r3')[0]).toMatchObject({ reason: 'busy' });
  });

  it('gives a freed slot to the next in line, never to a serve its requester cancelled', async () => {
    const { deliver, sent } = setup({ pools: { default: { concurrency: 1, maxQueued: 2 } } });
    deliver('p1', requestMsg('r1'));
    deliver('p2', requestMsg('r2'));
    deliver('p3', requestMsg('r3'));
    await flush();
    deliver('p2', cancelMsg('r2'));
    deliver('p1', cancelMsg('r1'));
    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(FakePeerConnection.instances[0].closed).toBe(true);
    await flush();
    expect(sent.filter((m) => m.type === 'chat-image-fetch-signal').map((m) => [m.to, m.requestId])).toEqual([
      ['p1', 'r1'],
      ['p3', 'r3'],
    ]);
  });

  it('holds a slot across an async start, and frees it at once if the serve ends meanwhile', async () => {
    const starts: string[] = [];
    let release: (started: ServeStart) => void = () => {};
    const { deliver } = setup({
      onRequest: (msg) => ({
        start: () => {
          starts.push(msg.requestId);
          if (msg.requestId !== 'r1') return served();
          return new Promise<ServeStart>((resolve) => {
            release = resolve;
          });
        },
      }),
    });
    deliver('p1', requestMsg('r1'));
    deliver('p2', requestMsg('r2'));
    expect(starts).toEqual(['r1']);

    deliver('p1', cancelMsg('r1'));
    expect(starts).toEqual(['r1', 'r2']);
    expect(FakePeerConnection.instances).toHaveLength(1);

    release(served());
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
  });

  it('declines unavailable for a start that throws or rejects', async () => {
    const { deliver, cancels } = setup({
      pools: { default: { concurrency: 2, maxQueued: 0 } },
      onRequest: (msg) => ({
        start: () => {
          if (msg.requestId === 'r1') throw new Error('gone');
          return Promise.reject(new Error('gone'));
        },
      }),
    });
    deliver('p1', requestMsg('r1'));
    deliver('p2', requestMsg('r2'));
    await flush();
    expect(cancels('r1')[0]).toMatchObject({ to: 'p1', reason: 'unavailable' });
    expect(cancels('r2')[0]).toMatchObject({ to: 'p2', reason: 'unavailable' });
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it('ignores a signal or a cancel for a serve from any other session', async () => {
    const { deliver } = setup();
    deliver('p1', requestMsg('r1'));
    await flush();
    const pc = FakePeerConnection.instances[0];

    deliver('p2', answer('r1', 'spoof'));
    deliver('p2', cancelMsg('r1'));
    await flush();
    expect(pc.remoteDescription).toBeNull();
    expect(pc.closed).toBe(false);

    deliver('p1', answer('r1', 'real'));
    await flush();
    expect(pc.remoteDescription).toEqual({ type: 'answer', sdp: 'real' });
  });

  it('frees the slot once however the link ends, and tells the requester when it failed', async () => {
    const { deliver, cancels } = setup({ pools: { default: { concurrency: 1, maxQueued: 3 } } });
    for (const i of [1, 2, 3, 4]) deliver(`p${i}`, requestMsg(`r${i}`));
    expect(FakePeerConnection.instances).toHaveLength(1);

    const done = FakePeerConnection.instances[0].channels[0];
    done.open();
    await flush();
    done.deliverControl({ t: 'ack-done' });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(2);

    FakePeerConnection.instances[1].setConnectionState('failed');
    await flush();
    expect(cancels('r2')).toEqual([{ type: 'chat-image-fetch-cancel', to: 'p2', requestId: 'r2', reason: 'unavailable' }]);
    expect(FakePeerConnection.instances).toHaveLength(3);

    const cancelled = FakePeerConnection.instances[2].channels[0];
    cancelled.open();
    cancelled.deliverControl({ t: 'cancel' });
    await flush();
    expect(cancels('r3')).toEqual([]);
    expect(FakePeerConnection.instances).toHaveLength(4);
  });

  it('never replaces an id already in use, in either direction', () => {
    const { pull, deliver, cancels } = setup({ pools: { default: { concurrency: 2, maxQueued: 0 } } });
    deliver('p1', requestMsg('r1'));
    deliver('p1', requestMsg('r1'));
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(cancels('r1')).toEqual([]);

    const mine = ask(pull, 'p2');
    deliver('p2', requestMsg(mine.id));
    expect(cancels(mine.id)).toEqual([{ type: 'chat-image-fetch-cancel', to: 'p2', requestId: mine.id, reason: 'busy' }]);
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(mine.on.fail).not.toHaveBeenCalled();
  });
});

describe('pull: pools, keys and withdraw', () => {
  it('holds one serve per key in a pool, and keeps pools apart', () => {
    const { deliver, cancels } = setup({
      pools: { default: { concurrency: 2, maxQueued: 2 }, catalog: { concurrency: 2, maxQueued: 0 } },
      onRequest: (msg) => ({ pool: msg.hashes[0], key: 'same-user', start: served }),
    });
    deliver('p1', { type: 'chat-image-fetch-request', requestId: 'd1', hashes: ['default'] });
    deliver('p1', { type: 'chat-image-fetch-request', requestId: 'd2', hashes: ['default'] });
    deliver('p1', { type: 'chat-image-fetch-request', requestId: 'c1', hashes: ['catalog'] });
    expect(cancels('d2')[0]).toMatchObject({ reason: 'busy' });
    expect(cancels('c1')).toEqual([]);
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it('withdraws what it names with that reason, starting nothing it withdraws, and calls nothing back', async () => {
    const end = vi.fn();
    const { pull, deliver, cancels } = setup({
      onRequest: (msg) => ({ meta: msg.requestId, start: () => ({ payloads: [blobPayload], on: { end } }) }),
    });
    deliver('p1', requestMsg('r1'));
    deliver('p2', requestMsg('r2'));
    const started = pull.withdraw(({ meta }) => (meta === 'r1' || meta === 'r2' ? 'denied' : null));
    expect(started.map((s) => s.id)).toEqual(['r1']);
    expect(cancels('r1')[0]).toMatchObject({ to: 'p1', reason: 'denied' });
    expect(cancels('r2')[0]).toMatchObject({ to: 'p2', reason: 'denied' });
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(FakePeerConnection.instances[0].closed).toBe(true);
    await flush();
    expect(end).not.toHaveBeenCalled();
  });

  it("tells a started serve once how it ended: done, or its requester's reason", async () => {
    const on = { done: vi.fn(), end: vi.fn(), payload: vi.fn() };
    const { deliver } = setup({
      pools: { default: { concurrency: 2, maxQueued: 0 } },
      onRequest: () => ({ start: () => ({ payloads: [blobPayload], on }) }),
    });
    deliver('p1', requestMsg('r1'));
    const dc = FakePeerConnection.instances[0].channels[0];
    dc.open();
    await flush();
    dc.deliverControl({ t: 'ack-done' });
    await flush();
    expect(on.payload).toHaveBeenCalledWith(0, true);
    expect(on.done).toHaveBeenCalledTimes(1);

    deliver('p2', requestMsg('r2'));
    deliver('p2', cancelMsg('r2', 'cancelled'));
    deliver('p2', cancelMsg('r2', 'cancelled'));
    expect(on.end.mock.calls).toEqual([[{ kind: 'declined', reason: 'cancelled' }]]);
    expect(on.done).toHaveBeenCalledTimes(1);
  });
});

describe('pull: sealed signals', () => {
  const warned = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.filter(([line]) => String(line).includes('handshake refused'));

  it('sends every outgoing signal as a box and never as a plain half', async () => {
    const { deliver, pull, sent } = setup();
    const { id } = ask(pull);
    await connect(deliver, 'host', id);
    deliver('p1', requestMsg('r1'));
    await flush();
    const signals = sent.filter((m) => m.type === 'chat-image-fetch-signal');
    expect(signals.length).toBeGreaterThanOrEqual(2);
    for (const m of signals) {
      expect(typeof m.box).toBe('string');
      expect(m).not.toHaveProperty('sdp');
      expect(m).not.toHaveProperty('candidate');
    }
  });

  it('refuses a box that opens to nothing, once per request', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { deliver, pull } = setup();
    const { id } = ask(pull);
    deliver('host', { type: 'chat-image-fetch-signal', requestId: id, box: 'junk' });
    deliver('host', { type: 'chat-image-fetch-signal', requestId: id, box: 'junk' });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(warned(warn)).toHaveLength(1);
    expect(String(warned(warn)[0][0])).toBe('[pull] chat-image host handshake refused');

    deliver('p1', requestMsg('r1'));
    await flush();
    const pc = FakePeerConnection.instances[0];
    deliver('p1', { type: 'chat-image-fetch-signal', requestId: 'r1', box: 'junk' });
    await flush();
    expect(pc.remoteDescription).toBeNull();
    expect(warned(warn)).toHaveLength(2);
    warn.mockRestore();
  });

  it('reaches no link when the request ended while the box opened', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { deliver, pull } = setup();
    const { id } = ask(pull);
    cipher.held = [];
    deliver('host', offer(id));
    expect(cipher.held).toHaveLength(1);
    pull.cancel(id);
    cipher.held.forEach((run) => run());
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(warned(warn)).toHaveLength(0);
    warn.mockRestore();
  });

  it('does not open a signal naming an unknown request or the wrong peer', async () => {
    const { deliver, pull } = setup();
    const { id } = ask(pull);
    deliver('host', offer('nobody'));
    deliver('stranger', offer(id));
    await flush();
    expect(openSignal).not.toHaveBeenCalled();
  });
});

describe('pull: reset', () => {
  it('ends everything, tells every peer, calls nothing back, and leaves the pull usable', async () => {
    const { pull, deliver, cancels, asked } = setup();
    const mine = ask(pull, 'host', [4]);
    const { dc } = await connect(deliver, 'host', mine.id);
    deliver('p1', requestMsg('r1'));
    deliver('p2', requestMsg('r2'));

    pull.reset();
    expect(cancels(mine.id)).toEqual([{ type: 'chat-image-fetch-cancel', to: 'host', requestId: mine.id, reason: 'cancelled' }]);
    expect(cancels('r1')[0]).toMatchObject({ to: 'p1', reason: 'unavailable' });
    expect(cancels('r2')[0]).toMatchObject({ to: 'p2', reason: 'unavailable' });
    // No channel cancel: a peer that sees only the link drop keeps its retry.
    expect(dc.controls()).not.toContainEqual({ t: 'cancel' });
    expect(FakePeerConnection.instances.every((pc) => pc.closed)).toBe(true);

    await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
    expect(mine.on.fail).not.toHaveBeenCalled();

    const again = ask(pull, 'host', [4]);
    expect(asked().at(-1)).toBe(again.id);
    deliver('p3', requestMsg('r3'));
    expect(FakePeerConnection.instances.at(-1)?.closed).toBe(false);
  });
});

describe('serveFromCache', () => {
  // Payload order is all that names an item on the wire, so a shift here serves one item under another's hash.
  it('keeps every item at its own index, anything it cannot serve riding as a skip', async () => {
    const has = vi.fn(async (hashes: string[]) => hashes.map((hash) => hash === 'c'));
    const read = vi.fn(async (hash: string) => new TextEncoder().encode(hash));
    const started = await serveFromCache(['a', 'b', 'c'], { owns: (hash) => hash !== 'a', has, read });
    expect(has).toHaveBeenCalledWith(['b', 'c']);
    if ('decline' in started) throw new Error('declined');
    const blobs = await Promise.all(started.payloads.map((payload) => payload()));
    expect(blobs.slice(0, 2)).toEqual([null, null]);
    expect(await (blobs[2] as Blob).text()).toBe('c');
    expect(read.mock.calls).toEqual([['c']]);
  });

  it('declines when it can serve none of them', async () => {
    const started = await serveFromCache(['a'], { owns: () => true, has: async () => [false], read: vi.fn() });
    expect(started).toEqual({ decline: 'unavailable' });
  });
});
