// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { DoorOpen } from 'lucide-react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveStatement, ownerStatement, type SpaceInfo } from '@chickadee/shared';
import { newIdentity } from './testIdentity';
import { readToasts, resetToasts } from './toasts';
import type { RefusalSource } from './refusal';

const playCue = vi.fn((..._a: unknown[]) => true);
vi.mock('./sfx', () => ({ playCue: (...a: unknown[]) => playCue(...a) }));

const SPACE = 'space-1';
const OTHER: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };
const [owner, other] = await Promise.all([newIdentity(), newIdentity()]);
const ROOMS: SpaceInfo['rooms'] = [{ id: 'general', box: 'box-general', label: 'General', icon: 'hash' }];

// The settings store reads window.chickadee at module load, so the bridge is stubbed before the dynamic imports.
let refusalOf: typeof import('./refusal').refusalOf;
let confirmDenial: typeof import('./refusal').confirmDenial;
let applyRefusal: typeof import('./refusal').applyRefusal;
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;
let openModal: typeof import('./modals').openModal;
let readOpenModal: typeof import('./modals').readOpenModal;
let resetModals: typeof import('./modals').resetModals;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'user-me' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ refusalOf, applyRefusal, confirmDenial } = await import('./refusal'));
  ({ readSetting, writeSetting } = await import('./settings'));
  ({ openModal, readOpenModal, resetModals } = await import('./modals'));
});

beforeEach(() => {
  vi.clearAllMocks();
  resetToasts();
  resetModals();
});

/** Seeds the Spaces and makes SPACE the active one. */
function seed(space: Partial<SpaceInfo> = {}): void {
  writeSetting('spaces', [{ id: SPACE, name: 'Lounge', rooms: [], ...space }, OTHER]);
  writeSetting('activeSpaceId', SPACE);
}

const stored = (id: string) => readSetting('spaces').find((s) => s.id === id);
const denied = (reason: 'banned' | 'space-locked' | 'space-full' | 'identity-conflict' | 'space-moved'): RefusalSource => ({ type: 'join-denied', spaceId: SPACE, reason });
const kicked = (reason: 'banned' | 'kicked'): RefusalSource => ({ type: 'kicked', scope: 'space', spaceId: SPACE, reason });
const apply = (src: RefusalSource): void => applyRefusal(SPACE, refusalOf(src)!);

describe('refusalOf', () => {
  const rows: [string, RefusalSource, string, string, { removes?: 'always' | 'unwelcomed'; cue?: 'kicked'; updateRequired?: boolean; keepsHistory?: boolean }][] = [
    ['banned', denied('banned'), 'You are banned from this Space.', 'You are banned from Lounge.', { removes: 'always', keepsHistory: true }],
    ['space-moved', denied('space-moved'), 'This Space moved · Ask the owner for the new code', 'Lounge moved · Ask the owner for the new code', { removes: 'always', keepsHistory: true }],
    ['space-locked', denied('space-locked'), 'This Space is locked.', 'This Space is locked.', { removes: 'unwelcomed' }],
    ['space-full', denied('space-full'), 'This Space is full. Try again once someone leaves.', 'This Space is full. Try again once someone leaves.', { removes: 'unwelcomed' }],
    [
      'identity-conflict',
      denied('identity-conflict'),
      "This server couldn't confirm who you are.",
      "This server couldn't confirm who you are.",
      { removes: 'unwelcomed' },
    ],
    ['kick ban', kicked('banned'), 'You were banned from this Space.', 'You were banned from Lounge.', { removes: 'always', cue: 'kicked', keepsHistory: true }],
    ['kick', kicked('kicked'), 'You were removed from this Space.', 'You were removed from Lounge.', { removes: 'always', cue: 'kicked', keepsHistory: true }],
    [
      'outdated close',
      { type: 'close', code: 4001, reason: 'anything the server says' },
      'This Space needs a newer Chickadee',
      'This Space needs a newer Chickadee',
      { updateRequired: true, removes: 'unwelcomed' },
    ],
    [
      'join secret close',
      { type: 'close', code: 4002, reason: 'Wrong or missing join secret.' },
      'Wrong join secret · Ask the Space owner for it',
      'Wrong join secret · Ask the Space owner for it',
      { removes: 'unwelcomed' },
    ],
    ['final close', { type: 'close', code: 4100, reason: 'Gone fishing.' }, 'Signaling server: Gone fishing.', 'Signaling server: Gone fishing.', { removes: 'unwelcomed' }],
    ['empty close', { type: 'close', code: 4999, reason: '  ' }, 'The signaling server refused the connection.', 'The signaling server refused the connection.', { removes: 'unwelcomed' }],
  ];

  it.each(rows)('%s', (_name, src, anonymous, named, expected) => {
    const r = refusalOf(src)!;
    expect(r.words(null)).toBe(anonymous);
    expect(r.words('Lounge')).toBe(named);
    expect(r.updateRequired).toBe(expected.updateRequired ?? false);
    expect(r.removes).toBe(expected.removes);
    expect(r.cue).toBe(expected.cue);
    expect(r.keepsHistory).toBe(expected.keepsHistory ?? false);
  });

  it('reads only a close in the final range as a refusal', () => {
    for (const code of [1000, 1005, 1006, 1008, 1013, 3999, 5000]) expect(refusalOf({ type: 'close', code, reason: 'server at capacity' }), String(code)).toBeNull();
  });

  it("says a session another device of the same identity replaced in the server's words, and stops reconnecting", () => {
    const r = refusalOf({ type: 'close', code: 4003, reason: 'Connected from another device' })!;
    expect(r.words(null)).toBe('Signaling server: Connected from another device');
    expect(r.removes).toBe('unwelcomed');
  });

  it("clamps the server's words", () => {
    expect(refusalOf({ type: 'close', code: 4100, reason: 'x'.repeat(500) })!.words(null)).toBe(`Signaling server: ${'x'.repeat(123)}`);
  });

  it("keeps a Space's saved chat when a server says it moved", () => {
    expect(refusalOf({ type: 'join-denied', spaceId: 'space-1', reason: 'space-moved' })!.keepsHistory).toBe(true);
  });
});

describe('confirmDenial', () => {
  const moved = async (signer = owner, statementFor = SPACE) => ({
    type: 'join-denied' as const,
    spaceId: SPACE,
    reason: 'space-moved' as const,
    ownerId: signer.userId,
    sig: await signer.sign(moveStatement(statementFor)),
  });

  it("removes a moved Space on the signature of the owner its record holds", async () => {
    seed({ ownerId: owner.userId });
    expect(await confirmDenial(SPACE, await moved())).toMatchObject({ removes: 'always', keepsHistory: true });
  });

  it('is a failed attempt for a welcomed Space without that word: another signer, another Space, or none', async () => {
    seed({ ownerId: owner.userId });
    for (const msg of [await moved(other), await moved(owner, OTHER.id), { ...(await moved()), sig: undefined }, { type: 'join-denied' as const, spaceId: SPACE, reason: 'space-moved' as const }]) {
      expect(await confirmDenial(SPACE, msg)).toBeNull();
    }
  });

  it('follows the hand-overs a denial carries from the owner the record holds', async () => {
    seed({ ownerId: owner.userId });
    const ownerChain = [{ gen: 1, ownerId: other.userId, sig: await owner.sign(ownerStatement(SPACE, 1, other.userId)) }];
    expect(await confirmDenial(SPACE, { type: 'join-denied', spaceId: SPACE, reason: 'banned', ownerId: other.userId, ownerChain })).toMatchObject({ removes: 'always' });
    expect(await confirmDenial(SPACE, { ...(await moved(other)), ownerChain })).toMatchObject({ removes: 'always' });
    const forged = [{ ...ownerChain[0]!, sig: await other.sign(ownerStatement(SPACE, 1, other.userId)) }];
    expect(await confirmDenial(SPACE, { type: 'join-denied', spaceId: SPACE, reason: 'banned', ownerId: other.userId, ownerChain: forged })).toBeNull();
  });

  it('removes a banned Space only when the denial names the owner its record holds', async () => {
    seed({ ownerId: owner.userId });
    const ban = { type: 'join-denied' as const, spaceId: SPACE, reason: 'banned' as const };
    expect(await confirmDenial(SPACE, { ...ban, ownerId: owner.userId })).toMatchObject({ removes: 'always', keepsHistory: true });
    expect(await confirmDenial(SPACE, { ...ban, ownerId: other.userId })).toBeNull();
    expect(await confirmDenial(SPACE, ban)).toBeNull();
  });

  it('trusts the owner a denial names for a record holding none, or one from before identity keys', async () => {
    for (const ownerId of [undefined, 'user-legacy']) {
      seed({ ownerId });
      expect(await confirmDenial(SPACE, await moved(other))).toMatchObject({ removes: 'always' });
      expect(await confirmDenial(SPACE, { type: 'join-denied', spaceId: SPACE, reason: 'banned', ownerId: other.userId })).toMatchObject({ removes: 'always' });
      expect(await confirmDenial(SPACE, { type: 'join-denied', spaceId: SPACE, reason: 'banned' })).toBeNull();
    }
  });

  it('still removes a record no welcome filled, as any refusal does', async () => {
    seed({ name: 'Space', sealed: ['name'] });
    expect(await confirmDenial(SPACE, { ...(await moved(other)), sig: undefined })).toMatchObject({ removes: 'unwelcomed' });
    expect(await confirmDenial(SPACE, { type: 'join-denied', spaceId: SPACE, reason: 'banned' })).toMatchObject({ removes: 'unwelcomed' });
  });

  it('passes every other denial through', async () => {
    seed();
    for (const reason of ['space-locked', 'space-full', 'identity-conflict'] as const) {
      expect(await confirmDenial(SPACE, { type: 'join-denied', spaceId: SPACE, reason })).toBe(refusalOf(denied(reason)));
    }
  });
});

describe('applyRefusal', () => {
  it('removes the active Space on a ban, saying so with the same door as a room kick', () => {
    seed();
    apply(kicked('banned'));
    expect(stored(SPACE)).toBeUndefined();
    expect(readToasts().map((t) => [t.text, t.icon])).toEqual([['You were banned from Lounge.', DoorOpen]]);
  });

  it('never removes a Space other than the active one, but still plays the kick cue', () => {
    seed();
    applyRefusal(OTHER.id, refusalOf(kicked('banned'))!);
    expect(stored(SPACE)).toBeDefined();
    expect(stored(OTHER.id)).toBeDefined();
    expect(readToasts()).toEqual([]);
    expect(playCue).toHaveBeenCalledWith('kicked');
  });

  it('removes a never-welcomed record on a lock, a full Space or an identity denial', () => {
    for (const reason of ['space-locked', 'space-full', 'identity-conflict'] as const) {
      seed({ name: 'Space', sealed: ['name'] });
      apply(denied(reason));
      expect(stored(SPACE), reason).toBeUndefined();
    }
  });

  it('keeps a welcomed Space refused for a reason that can pass', () => {
    for (const reason of ['space-locked', 'space-full', 'identity-conflict'] as const) {
      seed();
      apply(denied(reason));
      expect(stored(SPACE), reason).toBeDefined();
    }
    expect(readToasts()).toEqual([]);
  });

  it('keeps a welcomed Space whose name never opened', () => {
    seed({ name: 'Space', sealed: ['name'], boxes: { name: 'box-name' }, rooms: ROOMS });
    apply(denied('space-locked'));
    expect(stored(SPACE)).toBeDefined();
  });

  it('never names a Space by its placeholder', () => {
    seed({ name: 'Space', sealed: ['name'] });
    apply(denied('banned'));
    expect(readToasts().map((t) => t.text)).toEqual(['You are banned from this Space.']);
  });

  it('removes a moved Space, saying to ask for the new code', () => {
    seed();
    apply(denied('space-moved'));
    expect(stored(SPACE)).toBeUndefined();
    expect(readToasts().map((t) => t.text)).toEqual(['Lounge moved · Ask the owner for the new code']);
  });

  /** Applies `src` with a bridge that records chat-history clears; resolves with them. */
  function clearsOn(src: RefusalSource): unknown[][] {
    const bridge = window.chickadee;
    const clear = vi.fn();
    window.chickadee = { ...bridge, chatHistory: { clear } } satisfies BridgeStub as unknown as typeof window.chickadee;
    try {
      seed();
      apply(src);
      expect(stored(SPACE)).toBeUndefined();
      return clear.mock.calls;
    } finally {
      window.chickadee = bridge;
    }
  }

  // A kick or ban can be undone (a new invite, an unban): the Space back, its history comes back with it.
  it("keeps the Space's saved chat logs through a kick, a ban or a move", () => {
    for (const src of [kicked('kicked'), kicked('banned'), denied('banned'), denied('space-moved')]) expect(clearsOn(src)).toEqual([]);
  });

  it("closes that Space's settings modal and not another's", () => {
    seed();
    openModal({ kind: 'spaceSettings', spaceId: SPACE });
    apply(denied('banned'));
    expect(readOpenModal()).toBeNull();

    seed();
    openModal({ kind: 'spaceSettings', spaceId: OTHER.id });
    apply(denied('banned'));
    expect(readOpenModal()).toEqual({ kind: 'spaceSettings', spaceId: OTHER.id });
  });

  it('plays the cue only for a kick', () => {
    seed();
    apply(denied('banned'));
    expect(playCue).not.toHaveBeenCalled();
    seed();
    apply(kicked('kicked'));
    expect(playCue).toHaveBeenCalledWith('kicked');
  });

  // A first join refused by a close would leave a nameless Space whose pasted key stopped waiting.
  it('removes a never-welcomed record on a final close, and keeps a welcomed one', () => {
    seed({ name: 'Space', sealed: ['name'] });
    apply({ type: 'close', code: 4002, reason: 'nope' });
    expect(stored(SPACE)).toBeUndefined();
    expect(readToasts().map((t) => t.text)).toEqual(['Wrong join secret · Ask the Space owner for it']);

    resetToasts();
    seed();
    apply({ type: 'close', code: 4002, reason: 'nope' });
    expect(stored(SPACE)).toBeDefined();
    expect(readToasts()).toEqual([]);
  });

  // The record goes, and the lounge's Update button with it.
  it("offers Update on an outdated first join's notice, for 15 s", () => {
    vi.useFakeTimers();
    try {
      seed({ name: 'Space', sealed: ['name'] });
      apply({ type: 'close', code: 4001, reason: 'old' });
      expect(stored(SPACE)).toBeUndefined();
      const [toast] = readToasts();
      expect(toast?.text).toBe('This Space needs a newer Chickadee');
      expect(toast?.action?.label).toBe('Update');
      toast!.action!.run();
      expect(readOpenModal()).toEqual({ kind: 'about', tab: 'about' });

      vi.advanceTimersByTime(14_999);
      expect(readToasts()).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(readToasts()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
