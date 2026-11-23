import { describe, expect, it } from 'vitest';
import { CONNECTION_RATE_LIMIT, CONNECTION_RATE_WINDOW_MS, MAX_CONNECTIONS_PER_IP, MAX_WS_PAYLOAD, MSG_RATE_LIMIT, MSG_RATE_WINDOW_MS } from './config';
import { createConnectionGuards } from './guards';

describe('createConnectionGuards / admitIp', () => {
  it('admits up to the per-IP cap and refuses beyond it', () => {
    const guards = createConnectionGuards();
    for (let i = 0; i < MAX_CONNECTIONS_PER_IP; i++) {
      expect(guards.admitIp('1.2.3.4').admitted).toBe(true);
    }
    expect(guards.admitIp('1.2.3.4').admitted).toBe(false);
    expect(guards.ipCount('1.2.3.4')).toBe(MAX_CONNECTIONS_PER_IP);
  });

  it('a refused admission does not consume a slot', () => {
    const guards = createConnectionGuards();
    const slots = Array.from({ length: MAX_CONNECTIONS_PER_IP }, () => guards.admitIp('ip'));
    guards.admitIp('ip'); // refused
    guards.admitIp('ip'); // refused
    slots[0]!.release();
    expect(guards.ipCount('ip')).toBe(MAX_CONNECTIONS_PER_IP - 1);
    expect(guards.admitIp('ip').admitted).toBe(true);
  });

  it('release is idempotent: a socket can end via both close and error', () => {
    const guards = createConnectionGuards();
    const slot = guards.admitIp('ip');
    slot.release();
    slot.release();
    slot.release();
    expect(guards.ipCount('ip')).toBe(0);
  });

  it('releasing the last slot forgets the address rather than leaving a zero', () => {
    const guards = createConnectionGuards();
    guards.admitIp('ip').release();
    expect(guards.ipCount('ip')).toBe(0);
    expect(guards.admitIp('ip').admitted).toBe(true);
  });

  it('counts addresses independently', () => {
    const guards = createConnectionGuards();
    for (let i = 0; i < MAX_CONNECTIONS_PER_IP; i++) guards.admitIp('a');
    expect(guards.admitIp('a').admitted).toBe(false);
    expect(guards.admitIp('b').admitted).toBe(true);
  });

  it('E3: counts one IPv6 /64 as one address, since a home connection holds every address in it', () => {
    const guards = createConnectionGuards();
    for (let i = 0; i < MAX_CONNECTIONS_PER_IP; i++) expect(guards.admitIp(`2001:db8:1:2::${(i + 1).toString(16)}`).admitted).toBe(true);
    expect(guards.admitIp('2001:db8:1:2::ffff').admitted).toBe(false);
  });

  it('two servers in one process do not share a counter', () => {
    const first = createConnectionGuards();
    const second = createConnectionGuards();
    for (let i = 0; i < MAX_CONNECTIONS_PER_IP; i++) first.admitIp('ip');
    expect(first.admitIp('ip').admitted).toBe(false);
    expect(second.admitIp('ip').admitted).toBe(true);
  });
});

describe('createConnectionGuards / admitConnection', () => {
  it('admits up to the rate per address in one window, counting a /64 once, and again once it lapses', () => {
    const guards = createConnectionGuards();
    for (let i = 0; i < CONNECTION_RATE_LIMIT; i++) expect(guards.admitConnection(`2001:db8:1:2::${i + 1}`, 1000)).toBe(true);
    expect(guards.admitConnection('2001:db8:1:2::ffff', 1000)).toBe(false);
    expect(guards.admitConnection('203.0.113.7', 1000)).toBe(true);
    expect(guards.admitConnection('2001:db8:1:2::1', 1000 + CONNECTION_RATE_WINDOW_MS + 1)).toBe(true);
  });
});

describe('createConnectionGuards / isRateLimited', () => {
  const socket = (): object => ({});

  it('allows up to the limit within one window', () => {
    const guards = createConnectionGuards();
    const s = socket();
    for (let i = 0; i < MSG_RATE_LIMIT; i++) {
      expect(guards.isRateLimited(s, 1, 1_000)).toBe(false);
    }
    expect(guards.isRateLimited(s, 1, 1_000)).toBe(true);
  });

  it('resets once the window rolls over', () => {
    const guards = createConnectionGuards();
    const s = socket();
    for (let i = 0; i < MSG_RATE_LIMIT; i++) guards.isRateLimited(s, 1, 1_000);
    expect(guards.isRateLimited(s, 1, 1_000)).toBe(true);
    // The window closes strictly AFTER resetAt, so the boundary tick is still inside it.
    expect(guards.isRateLimited(s, 1, 1_000 + MSG_RATE_WINDOW_MS)).toBe(true);
    expect(guards.isRateLimited(s, 1, 1_000 + MSG_RATE_WINDOW_MS + 1)).toBe(false);
  });

  it('meters each socket separately', () => {
    const guards = createConnectionGuards();
    const noisy = socket();
    const quiet = socket();
    for (let i = 0; i < MSG_RATE_LIMIT; i++) guards.isRateLimited(noisy, 1, 1_000);
    expect(guards.isRateLimited(noisy, 1, 1_000)).toBe(true);
    expect(guards.isRateLimited(quiet, 1, 1_000)).toBe(false);
  });

  it('limits bytes as well as messages, with room for two worst-case joins', () => {
    const guards = createConnectionGuards();
    const s = socket();
    expect(guards.isRateLimited(s, MAX_WS_PAYLOAD, 1_000)).toBe(false);
    expect(guards.isRateLimited(s, MAX_WS_PAYLOAD, 1_000)).toBe(false);
    expect(guards.isRateLimited(s, 1, 1_000)).toBe(true);
  });
});
