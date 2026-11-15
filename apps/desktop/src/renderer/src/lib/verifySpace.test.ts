// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { combineVerifyResults, verifySpace } from './verifySpace';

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
