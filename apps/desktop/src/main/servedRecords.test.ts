import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  settings: { userId: 'me'.padEnd(43, 'e'), spaces: [] as { id: string; ownerId: string; hosted: true }[], hostTls: { fp: 'F'.repeat(43) } },
  save: vi.fn(),
  push: vi.fn(),
}));

vi.mock('./settings', () => ({ getSettings: () => env.settings, saveSettings: env.save }));
vi.mock('./mainWindow', () => ({ pushToRenderer: env.push }));

import { createServedRecords } from './servedRecords';

const ledgerOf = (rev: number) => ({ gen: 0, rev, hosts: [], bans: [], switches: {}, sig: 's' });
const snapOf = (id: string, over: object = {}) => ({ id, ownerId: `owner-${id}`, fallbackUrls: [], rooms: [], ...over }) as never;
const tick = () => new Promise((resolve) => setImmediate(resolve));

const snaps = new Map<string, never>();
const reconcile = vi.fn();
const records = createServedRecords({ snapshot: (id) => snaps.get(id) ?? null, reconcile });

beforeEach(() => {
  records.release();
  snaps.clear();
  env.settings.spaces = ['a', 'b'].map((id) => ({ id, ownerId: `owner-${id}`, hosted: true as const }));
  env.save.mockReset().mockImplementation((partial: object) => Object.assign(env.settings, partial));
  env.push.mockReset();
  reconcile.mockReset();
});

describe('served records', () => {
  it('saves the patched record once and reconciles once, with no claim', async () => {
    snaps.set('a', snapOf('a', { ledger: ledgerOf(2) }));
    records.changed('a');
    records.changed('a');
    await tick();
    expect(env.save).toHaveBeenCalledOnce();
    expect(env.save.mock.calls[0]![0].spaces[0]).toMatchObject({ id: 'a', ledger: ledgerOf(2) });
    expect(reconcile).toHaveBeenCalledOnce();
  });

  it('pushes the changed Spaces once to a claimed renderer and saves nothing', async () => {
    records.claim();
    snaps.set('a', snapOf('a', { ledger: ledgerOf(2) }));
    snaps.set('b', snapOf('b', { ledger: ledgerOf(3) }));
    records.changed('a');
    records.changed('a');
    await tick();
    expect(env.push).toHaveBeenCalledOnce();
    expect(env.push).toHaveBeenCalledWith('chickadee:served-snapshots-changed', [{ spaceId: 'a', snap: snapOf('a', { ledger: ledgerOf(2) }) }]);
    expect(env.save).not.toHaveBeenCalled();
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('answers a claim with every served Space the server holds', () => {
    env.settings.spaces.push({ id: 'c', ownerId: 'owner-c', hosted: true }, { id: 'u', ownerId: 'owner-u' } as never);
    snaps.set('a', snapOf('a'));
    snaps.set('c', snapOf('c'));
    snaps.set('u', snapOf('u'));
    expect(records.claim()).toEqual([{ spaceId: 'a', snap: snapOf('a') }, { spaceId: 'c', snap: snapOf('c') }]);
  });

  it('saves nothing for a snapshot the record already holds', async () => {
    snaps.set('a', snapOf('a'));
    records.changed('a');
    await tick();
    expect(env.save).not.toHaveBeenCalled();
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('writes every served Space at once on release', () => {
    snaps.set('a', snapOf('a', { ledger: ledgerOf(2) }));
    snaps.set('b', snapOf('b', { ledger: ledgerOf(3) }));
    records.release();
    expect(env.save).toHaveBeenCalledOnce();
    expect(env.save.mock.calls[0]![0].spaces).toMatchObject([{ ledger: ledgerOf(2) }, { ledger: ledgerOf(3) }]);
  });

  it('saves a change pushed to a renderer that is released afterwards', async () => {
    records.claim();
    snaps.set('a', snapOf('a', { ledger: ledgerOf(2) }));
    records.changed('a');
    await tick();
    expect(env.push).toHaveBeenCalledOnce();
    expect(env.save).not.toHaveBeenCalled();
    records.release();
    expect(env.save).toHaveBeenCalledOnce();
    expect(env.save.mock.calls[0]![0].spaces[0]).toMatchObject({ ledger: ledgerOf(2) });
  });

  it('saves, not pushes, the next change after a release', async () => {
    records.claim();
    records.release();
    snaps.set('a', snapOf('a', { ledger: ledgerOf(2) }));
    records.changed('a');
    await tick();
    expect(env.push).not.toHaveBeenCalled();
    expect(env.save).toHaveBeenCalledOnce();
  });
});
