import { describe, expect, it } from 'vitest';
import { createHostWalk, type HostWalk } from './hostWalk';
import { FAILOVER_HOLD_MS } from './reconnectPolicy';

const PRIMARY = 'ws://primary:1';
const BACKUP = 'ws://backup:2';
const THIRD = 'ws://third:3';
const FP = `?fp=${'A'.repeat(43)}`;
const LAN = `wss://192.168.2.5:1/${FP}`;
const PUBLIC = `wss://203.0.113.7:1/${FP}`;

function walking(urls: () => readonly string[]): HostWalk {
  const walk = createHostWalk();
  walk.start(urls, () => []);
  return walk;
}

/** What the hook dials from `next()`: the stay address alone, else the host's first address. */
function dial(walk: HostWalk): string {
  const next = walk.next();
  return next ? next.stayUrl || next.addresses[0] : '';
}

/** A socket lost for no refusal, then the retry's connect, as the hook runs them. */
function dropAndRedial(walk: HostWalk, now: number): string {
  walk.dropped(now);
  walk.retry(now);
  return dial(walk);
}

/** Primary down at the start, so the session lands on the backup and is welcomed there. */
function onBackup(urls: () => readonly string[] = () => [PRIMARY, BACKUP]): HostWalk {
  const walk = walking(urls);
  dial(walk);
  expect(dropAndRedial(walk, 0)).toBe(BACKUP);
  walk.welcomed(BACKUP);
  return walk;
}

describe('host walk', () => {
  it('reaches the next host at once when it never welcomed us, and wraps past the last', () => {
    const walk = walking(() => [PRIMARY, BACKUP, THIRD]);
    expect(dial(walk)).toBe(PRIMARY);
    expect([1, 2, 3].map((t) => dropAndRedial(walk, t))).toEqual([BACKUP, THIRD, PRIMARY]);
  });

  it('stays on a lone host, and says so with none', () => {
    const lone = walking(() => [PRIMARY]);
    dial(lone);
    expect(dropAndRedial(lone, 0)).toBe(PRIMARY);
    expect(walking(() => []).next()).toBeNull();
  });

  it('retries the server it was connected to before walking to a backup', () => {
    const walk = walking(() => [PRIMARY, BACKUP]);
    dial(walk);
    walk.welcomed(PRIMARY);
    expect(dropAndRedial(walk, 0)).toBe(PRIMARY);
  });

  it('keeps retrying the host that welcomed us until the hold-down passes, then reaches the next', () => {
    const walk = walking(() => [PRIMARY, BACKUP]);
    dial(walk);
    walk.welcomed(PRIMARY);
    for (let t = 0; t < 3; t++) expect(dropAndRedial(walk, t)).toBe(PRIMARY);
    expect(dropAndRedial(walk, FAILOVER_HOLD_MS)).toBe(BACKUP);
  });

  it('holds to the welcomed host and those above it, never the ones below', () => {
    const walk = onBackup(() => [PRIMARY, BACKUP, THIRD]);
    expect([0, 1, 2, 3].map((t) => dropAndRedial(walk, t))).toEqual([BACKUP, PRIMARY, BACKUP, PRIMARY]);
  });

  it('walks the backup list as it stands when the primary fails, not as it was at start', () => {
    let urls = [PRIMARY];
    const walk = walking(() => urls);
    dial(walk);
    walk.welcomed(PRIMARY);
    urls = [PRIMARY, BACKUP];
    expect(dropAndRedial(walk, 0)).toBe(PRIMARY);
    expect(dropAndRedial(walk, FAILOVER_HOLD_MS)).toBe(BACKUP);
  });

  it('lists the hosts above a backup, and none once the walk ranks the host it is on first', () => {
    let urls = [PRIMARY, BACKUP];
    const walk = onBackup(() => urls);
    expect(walk.above()).toEqual([[PRIMARY]]);
    urls = [BACKUP, PRIMARY];
    expect(walk.above()).toEqual([]);
  });

  it("treats a PC's addresses as one host, with none above another address of host 0", () => {
    const walk = walking(() => [LAN, PUBLIC]);
    expect(walk.next()).toMatchObject({ addresses: [LAN, PUBLIC], usingFallback: false });
    walk.welcomed(PUBLIC);
    expect(walk.above()).toEqual([]);
  });

  it('returns to the backup when a lock refuses the fail-back join, and lists no host above for the session', () => {
    const walk = onBackup();
    walk.failBack(0);
    expect(walk.next()).toMatchObject({ addresses: [PRIMARY], usingFallback: false });
    expect(walk.lockRefused()).toBe(true);
    expect(dropAndRedial(walk, 0)).toBe(BACKUP);
    walk.welcomed(BACKUP);
    expect(walk.above()).toEqual([]);
  });

  it('takes no lock refusal of an ordinary join as a fail-back', () => {
    const walk = onBackup();
    expect(dropAndRedial(walk, 0)).toBe(BACKUP);
    expect(walk.lockRefused()).toBe(false);
    expect(walk.above()).toEqual([[PRIMARY]]);
  });
});
