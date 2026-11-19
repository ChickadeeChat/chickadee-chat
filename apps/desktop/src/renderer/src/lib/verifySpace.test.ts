// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { combineVerifyResults, firstFound, publishHostAt, verifySpace } from './verifySpace';

describe('verifySpace', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists exactly the endpoints that answered exists, in input order', async () => {
    const answers: Record<string, 'exists' | 'unknown' | 'down'> = { 'ws://a:1': 'exists', 'ws://b:1': 'down', 'ws://c:1': 'unknown', 'ws://d:1': 'exists' };
    class FakeSocket {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public url: string) {
        queueMicrotask(() => {
          const answer = answers[this.url];
          if (answer === 'down') this.onerror?.();
          else this.onopen?.();
        });
      }
      send(): void {
        const exists = answers[this.url] === 'exists';
        queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: 'space-status', spaceId: 's', exists, ...(exists ? {} : { reason: 'not-found' }) }) }));
      }
      close(): void {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    const { result, found } = await verifySpace('s', Object.keys(answers));
    expect(result).toBe('exists');
    expect(found).toEqual(['ws://a:1', 'ws://d:1']);
  });

  it("keeps this build's join secret from a server it was not set for, and gives it to its own", async () => {
    const secrets: { url: string; secret: unknown }[] = [];
    class FakeSocket {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public url: string) {
        queueMicrotask(() => this.onopen?.());
      }
      send(data: string): void {
        secrets.push({ url: this.url, secret: JSON.parse(data).secret });
        queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: 'space-status', spaceId: 's', exists: true }) }));
      }
      close(): void {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    window.chickadee = { signalingUrl: 'wss://ours.example', joinSecret: 'build-secret' } as unknown as typeof window.chickadee;
    try {
      await verifySpace('s', ['ws://198.51.100.66:28080', 'wss://ours.example/']);
    } finally {
      window.chickadee = undefined as unknown as typeof window.chickadee;
    }
    expect(secrets).toHaveLength(2);
    expect(secrets).toContainEqual({ url: 'ws://198.51.100.66:28080', secret: '' });
    expect(secrets).toContainEqual({ url: 'wss://ours.example/', secret: 'build-secret' });
  });

  it('finds nothing for no endpoints', async () => {
    expect(await verifySpace('s', [])).toEqual({ result: 'unreachable', found: [] });
  });
});

describe('firstFound', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Sockets that answer per url: 'exists', 'not-found', or never ('dead'). */
  function stub(answers: Record<string, 'exists' | 'not-found' | 'dead'>): void {
    class FakeSocket {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public url: string) {
        queueMicrotask(() => this.onopen?.());
      }
      send(): void {
        const answer = answers[this.url];
        if (answer === 'dead') return;
        queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: 'space-status', spaceId: 's', exists: answer === 'exists', ...(answer === 'exists' ? {} : { reason: 'not-found' }) }) }));
      }
      close(): void {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
  }

  it('resolves the first address that exists without waiting for a dead one', async () => {
    stub({ 'ws://dead:1': 'dead', 'ws://live:1': 'exists' });
    expect(await firstFound('s', ['ws://dead:1', 'ws://live:1'])).toBe('ws://live:1');
  });

  it('is null once every address answered otherwise, or when there are none', async () => {
    stub({ 'ws://a:1': 'not-found', 'ws://b:1': 'not-found' });
    expect(await firstFound('s', ['ws://a:1', 'ws://b:1'])).toBeNull();
    expect(await firstFound('s', [])).toBeNull();
  });
});

describe('publishHostAt', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const MSG = { type: 'host-addresses' as const, spaceId: 's', userId: 'u', fp: 'f', seq: 1, urls: [] as string[], sig: 'x' };

  /** A socket that opens, answers the send with `reply` and closes, or errors before opening. */
  function stub(reply: 'error' | object[]): void {
    class FakeSocket {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public url: string) {
        queueMicrotask(() => (reply === 'error' ? this.onerror?.() : this.onopen?.()));
      }
      send(): void {
        if (reply === 'error') return;
        queueMicrotask(() => {
          for (const data of reply) this.onmessage?.({ data: JSON.stringify(data) });
          this.onclose?.();
        });
      }
      close(): void {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
  }

  it('is true only when the ack for its Space accepts the addresses', async () => {
    stub([{ type: 'host-addresses-ack', spaceId: 's', accepted: true }]);
    expect(await publishHostAt('ws://h:1', MSG)).toBe(true);
    stub([{ type: 'host-addresses-ack', spaceId: 's', accepted: false }]);
    expect(await publishHostAt('ws://h:1', MSG)).toBe(false);
    stub([{ type: 'host-addresses-ack', spaceId: 'other', accepted: true }]);
    expect(await publishHostAt('ws://h:1', MSG)).toBe(false);
    stub('error');
    expect(await publishHostAt('ws://h:1', MSG)).toBe(false);
  });

  it('gives up on a server that opens and never answers', async () => {
    vi.useFakeTimers();
    class Silent {
      onopen: (() => void) | null = null;
      onmessage: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.());
      }
      send(): void {}
      close(): void {}
    }
    vi.stubGlobal('WebSocket', Silent);
    const answer = publishHostAt('ws://h:1', MSG);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await answer).toBe(false);
  });
});

describe('combineVerifyResults', () => {
  it('any server that knows the Space wins', () => {
    expect(combineVerifyResults(['unreachable', 'not-found', 'exists'])).toBe('exists');
  });

  it('a wrong secret outranks another server not knowing the Space, which may be behind it', () => {
    expect(combineVerifyResults(['not-found', 'wrong-secret'])).toBe('wrong-secret');
  });

  it("an older server's refusal outranks not-found, since it may hide an empty Space", () => {
    expect(combineVerifyResults(['not-found', 'refused'])).toBe('refused');
  });

  it('not-found once any server answered; unreachable only when none did', () => {
    expect(combineVerifyResults(['unreachable', 'not-found'])).toBe('not-found');
    expect(combineVerifyResults(['unreachable', 'unreachable'])).toBe('unreachable');
    expect(combineVerifyResults([])).toBe('unreachable');
  });
});
