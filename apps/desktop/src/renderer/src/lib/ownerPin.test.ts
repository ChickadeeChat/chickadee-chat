import { describe, expect, it } from 'vitest';
import { ownerStatement, type OwnerLink } from '@chickadee/shared';
import { pinVerdict, stepsHold, type PinVerdict } from './ownerPin';
import { newIdentity } from './testIdentity';

const SPACE = 'space-1';
const [creator, next, last, squatter] = await Promise.all([newIdentity(), newIdentity(), newIdentity(), newIdentity()]);
const link = async (gen: number, to: string, by = creator): Promise<OwnerLink> => ({ gen, ownerId: to, sig: await by.sign(ownerStatement(SPACE, gen, to)) });
const CHAIN = [await link(1, next.userId), await link(2, last.userId, next)];
// Handed on and back again: the creator owns it two generations on.
const BACK = [CHAIN[0]!, await link(2, creator.userId, next)];

type Patch = Extract<PinVerdict, { kind: 'follow' }>['patch'];

/** What the record then holds, once a verdict's signatures are checked; or why nothing applies. */
async function settled(verdict: PinVerdict): Promise<Patch | 'mismatch' | 'forged'> {
  if (verdict.kind === 'mismatch') return 'mismatch';
  return (await stepsHold(verdict.steps)) ? verdict.patch : 'forged';
}

describe('pinVerdict', () => {
  it.each<[string, Patch, string | null, OwnerLink[], Patch | 'mismatch' | 'forged']>([
    ['the owner the record holds', { ownerId: creator.userId }, creator.userId, [], {}],
    ['a server naming no owner', { ownerId: creator.userId }, null, [], {}],
    ['the owner the record holds, named without its hand-overs', { ownerId: creator.userId, ownerChain: BACK }, creator.userId, [], {}],
    ['the owner the record holds, with hand-overs reaching past it', { ownerId: creator.userId }, creator.userId, BACK, { ownerId: creator.userId, ownerChain: BACK }],
    ['an owner the hand-overs lead to', { ownerId: creator.userId }, last.userId, CHAIN, { ownerId: last.userId, ownerChain: CHAIN }],
    ['an owner already followed part of the way', { ownerId: next.userId, ownerChain: CHAIN.slice(0, 1) }, last.userId, CHAIN, { ownerId: last.userId, ownerChain: CHAIN }],
    ['an owner named with no hand-overs', { ownerId: creator.userId }, squatter.userId, [], 'mismatch'],
    ['a hand-over the record has already passed', { ownerId: creator.userId, ownerChain: BACK }, next.userId, BACK.slice(0, 1), 'mismatch'],
    ['hand-overs that skip a generation', { ownerId: creator.userId }, last.userId, CHAIN.slice(1), 'mismatch'],
    ['hand-overs that end elsewhere', { ownerId: creator.userId }, squatter.userId, CHAIN, 'mismatch'],
    ['a record with no owner yet', {}, squatter.userId, [], { ownerId: squatter.userId, ownerChain: undefined }],
    ['a record with no owner yet, and the hand-overs that led to its first', {}, last.userId, CHAIN, { ownerId: last.userId, ownerChain: CHAIN }],
    ['a record with no owner yet, and hand-overs that end elsewhere', {}, squatter.userId, CHAIN, { ownerId: squatter.userId, ownerChain: undefined }],
    ['a record with an owner from before identity keys', { ownerId: 'user-legacy' }, squatter.userId, [], { ownerId: squatter.userId, ownerChain: undefined }],
  ])('%s', async (_name, record, ownerId, chain, expected) => {
    expect(await settled(pinVerdict(SPACE, record, ownerId, chain))).toStrictEqual(expected);
  });

  it('finds a forged hand-over out only when it checks the signature', async () => {
    const forged = [await link(1, squatter.userId, squatter)];
    expect(await settled(pinVerdict(SPACE, { ownerId: creator.userId }, squatter.userId, forged))).toBe('forged');
    const otherSpace = [{ ...CHAIN[0]!, sig: await creator.sign(ownerStatement('space-2', 1, next.userId)) }];
    expect(await settled(pinVerdict(SPACE, { ownerId: creator.userId }, next.userId, otherSpace))).toBe('forged');
    // Kept, unsigned links ending at the held owner would pin it at a generation no real hand-over follows.
    const unsigned = [{ gen: 1, ownerId: creator.userId, sig: 'x'.repeat(86) }];
    expect(await settled(pinVerdict(SPACE, { ownerId: creator.userId }, creator.userId, unsigned))).toBe('forged');
  });
});
