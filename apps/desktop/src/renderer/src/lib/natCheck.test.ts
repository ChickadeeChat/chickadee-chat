import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkNetwork, classifyNat, lastNatVerdict, resetNatCheck } from './natCheck';

const cand = (type: string, port: number | null, relatedPort: number | null, protocol = 'udp') => ({ type, protocol, port, relatedPort });

describe('classifyNat', () => {
  it('is open with one reflexive candidate', () => {
    expect(classifyNat([cand('host', 5000, null), cand('srflx', 40000, 5000)])).toBe('open');
  });

  it('is strict when one local port is mapped to two ports', () => {
    expect(classifyNat([cand('srflx', 40000, 5000), cand('srflx', 40001, 5000)])).toBe('strict');
  });

  it('is open for reflexive candidates of different local ports', () => {
    expect(classifyNat([cand('srflx', 40000, 5000), cand('srflx', 40001, 5001)])).toBe('open');
  });

  it('is blocked with no udp reflexive candidate; host, relay and tcp are ignored', () => {
    expect(classifyNat([])).toBe('blocked');
    expect(classifyNat([cand('host', 5000, null), cand('relay', 1, 2), cand('srflx', 3, 4, 'tcp')])).toBe('blocked');
  });
});

class FakePc {
  static last: FakePc;
  static made = 0;
  closed = false;
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  constructor(public config: RTCConfiguration) {
    FakePc.last = this;
    FakePc.made += 1;
  }
  createDataChannel(): void {}
  async createOffer(): Promise<object> {
    return {};
  }
  async setLocalDescription(): Promise<void> {}
  close(): void {
    this.closed = true;
  }
  emit(candidate: object | null): void {
    this.onicecandidate?.({ candidate });
  }
}
const Pc = FakePc as unknown as typeof RTCPeerConnection;
const STUN = [{ urls: 'stun:a' }];
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

describe('checkNetwork', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    resetNatCheck();
    FakePc.made = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('resolves at the cutoff when gathering never ends, and closes the connection', async () => {
    const run = checkNetwork(STUN, Pc);
    await flush();
    FakePc.last.emit(cand('srflx', 40000, 5000));
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(run).resolves.toBe('open');
    expect(FakePc.last.closed).toBe(true);
  });

  it('resolves early on end-of-candidates, stores the verdict and tells listeners', async () => {
    const run = checkNetwork([{ urls: 'stun:a' }, { urls: 'turn:b' }], Pc);
    await flush();
    expect(FakePc.last.config.iceServers).toEqual([{ urls: 'stun:a' }]);
    FakePc.last.emit(cand('host', 5000, null));
    FakePc.last.emit(null);
    await expect(run).resolves.toBe('blocked');
    expect(lastNatVerdict()).toBe('blocked');
    expect(console.info).toHaveBeenCalledWith('[net] network check: blocked');
  });

  it('shares one run between concurrent calls', async () => {
    const a = checkNetwork(STUN, Pc);
    const b = checkNetwork(STUN, Pc);
    expect(b).toBe(a);
    await flush();
    FakePc.last.emit(null);
    await a;
    expect(FakePc.made).toBe(1);
  });

  it('is no-stun, with no connection made, when the list holds no STUN entry', async () => {
    await expect(checkNetwork([], Pc)).resolves.toBe('no-stun');
    expect(FakePc.made).toBe(0);
    await expect(checkNetwork([{ urls: 'turn:b' }], Pc)).resolves.toBe('no-stun');
    expect(FakePc.made).toBe(0);
    expect(console.info).toHaveBeenCalledWith('[net] network check: no-stun');
  });
});
