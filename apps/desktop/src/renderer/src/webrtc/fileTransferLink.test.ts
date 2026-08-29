// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSendLink } from './fileTransferLink';
import { installRtcFakes, lastPeerConnection, type FakeDataChannel } from './rtcFakes';

let restore: () => void;
beforeEach(() => { restore = installRtcFakes(); });
afterEach(() => { restore(); vi.restoreAllMocks(); });

function makeSendLink(bytes = 8) {
  const cb = {
    onProgress: vi.fn<(bytes: number) => void>(),
    onDone: vi.fn<() => void>(),
    onError: vi.fn<(reason: string) => void>(),
    onPeerCancel: vi.fn<() => void>(),
  };
  const file = new File([new Uint8Array(bytes)], 'clip.bin');
  const link = createSendLink({
    transferId: 't1',
    file,
    iceServers: [],
    sendSignal: vi.fn(),
    cb,
  });
  const pc = lastPeerConnection();
  return { link, cb, pc, dc: pc.channels[0] as FakeDataChannel };
}

describe('createSendLink — control frames', () => {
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

  it('settles once — a cancel after an error does not fire a second callback', () => {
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

describe('createSendLink — connection state', () => {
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

describe('createSendLink — flow control', () => {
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

  it('a control send that throws is swallowed — the peer state watch is the ground truth', () => {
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

describe('createSendLink — teardown', () => {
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
