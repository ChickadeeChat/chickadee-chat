import { describe, expect, it } from 'vitest';
import { ownerStatement, type OwnerLink, type ServerMessage, type SpaceInfo } from '@chickadee/shared';
import { pinVerdict, stepsHold, type PinVerdict } from './ownerPin';
import { decideSpaceSync } from './spaceSync';
import { newIdentity } from './testIdentity';

const SPACE = 'space-1';
const [creator, next, last, squatter] = await Promise.all([newIdentity(), newIdentity(), newIdentity(), newIdentity()]);
const link = async (gen: number, to: string, by = creator): Promise<OwnerLink> => ({ gen, ownerId: to, sig: await by.sign(ownerStatement(SPACE, gen, to)) });
const CHAIN = [await link(1, next.userId), await link(2, last.userId, next)];

/** The verdict, with a `verify` one checked through. */
async function settled(verdict: PinVerdict): Promise<string> {
  return verdict.kind === 'verify' ? ((await stepsHold(verdict.steps)) ? 'holds' : 'forged') : verdict.kind;
}

describe('pinVerdict', () => {
  it.each([
    ['the owner the record holds', { ownerId: creator.userId }, creator.userId, [], 'same'],
    ['a server naming no owner', { ownerId: creator.userId }, null, [], 'same'],
    ['an owner the hand-overs lead to', { ownerId: creator.userId }, last.userId, CHAIN, 'holds'],
    ['an owner already followed part of the way', { ownerId: next.userId, ownerChain: CHAIN.slice(0, 1) }, last.userId, CHAIN, 'holds'],
    ['an owner named with no hand-overs', { ownerId: creator.userId }, squatter.userId, [], 'mismatch'],
    ['hand-overs that skip a generation', { ownerId: creator.userId }, last.userId, CHAIN.slice(1), 'mismatch'],
    ['hand-overs that end elsewhere', { ownerId: creator.userId }, squatter.userId, CHAIN, 'mismatch'],
    ['a record with no owner yet', {}, squatter.userId, [], 'adopt'],
    ['a record with an owner from before identity keys', { ownerId: 'user-legacy' }, squatter.userId, [], 'adopt'],
  ] as const)('%s', async (_name, record, ownerId, chain, expected) => {
    expect(await settled(pinVerdict(SPACE, record, ownerId, chain))).toBe(expected);
  });

  it('finds a forged hand-over out only when it checks the signature', async () => {
    const forged = [await link(1, squatter.userId, squatter)];
    expect(await settled(pinVerdict(SPACE, { ownerId: creator.userId }, squatter.userId, forged))).toBe('forged');
    const otherSpace = [{ ...CHAIN[0]!, sig: await creator.sign(ownerStatement('space-2', 1, next.userId)) }];
    expect(await settled(pinVerdict(SPACE, { ownerId: creator.userId }, next.userId, otherSpace))).toBe('forged');
  });
});

describe('the pin after a message that names the owner it already holds', () => {
  type OwnerState = Extract<ServerMessage, { type: 'owner-state' }>;
  const record = (over: Partial<SpaceInfo> = {}): SpaceInfo => ({ id: SPACE, name: 'S', rooms: [], ownerId: creator.userId, ...over });
  const says = (ownerId: string | null, ownerChain?: OwnerLink[]): OwnerState => ({ type: 'owner-state', spaceId: SPACE, ownerId, ...(ownerChain ? { ownerChain } : {}) });

  /** The record once `msg` went the way useSignaling takes it: the verdict first, then lib/spaceSync's write. */
  async function after(held: SpaceInfo, msg: OwnerState): Promise<SpaceInfo> {
    const verdict = await settled(pinVerdict(SPACE, held, msg.ownerId, msg.ownerChain ?? []));
    if (verdict === 'mismatch' || verdict === 'forged') return held;
    const ctx = { currentSpaceId: SPACE, currentRoomId: null, userId: 'me', findSpace: () => held, seeded: true, home: '', endpoint: '' };
    return { ...held, ...decideSpaceSync(msg, ctx).record?.patch };
  }

  it.fails('still refuses a squatter after a server named no owner', async () => {
    const held = await after(record(), says(null));
    expect(await settled(pinVerdict(SPACE, held, squatter.userId, []))).toBe('mismatch');
  });

  it.fails('still refuses a replayed hand-over after a server named its owner with none', async () => {
    const there = await link(1, next.userId);
    const back = await link(2, creator.userId, next);
    const held = await after(record({ ownerChain: [there, back] }), says(creator.userId));
    expect(await settled(pinVerdict(SPACE, held, next.userId, [there]))).toBe('mismatch');
  });

  it.fails('still follows the next hand-over after a server named its owner with unsigned ones', async () => {
    const held = await after(record(), says(creator.userId, [{ gen: 1, ownerId: creator.userId, sig: 'x'.repeat(86) }]));
    expect(await settled(pinVerdict(SPACE, held, next.userId, [await link(1, next.userId)]))).toBe('holds');
  });
});
