import { describe, expect, it } from 'vitest';
import { MAX_OWNER_CHAIN, ownerStatement, ownerSteps, sanitizeOwnerChain } from './identity';

const key = (c: string): string => c.repeat(43);
const SIG = 's'.repeat(86);
const link = (gen: number, owner: string) => ({ gen, ownerId: key(owner), sig: SIG });

describe('sanitizeOwnerChain', () => {
  it('keeps a consecutive run, the newest MAX_OWNER_CHAIN links of a longer one', () => {
    expect(sanitizeOwnerChain([link(3, 'a'), link(4, 'b')])).toEqual([link(3, 'a'), link(4, 'b')]);
    const long = Array.from({ length: MAX_OWNER_CHAIN + 3 }, (_, i) => link(i + 1, 'abcdefghijklmnop'[i]!));
    expect(sanitizeOwnerChain(long)).toEqual(long.slice(-MAX_OWNER_CHAIN));
  });

  it('drops the whole chain when any link is malformed or out of sequence, since a broken run proves nothing', () => {
    for (const chain of [
      [link(1, 'a'), link(3, 'b')],
      [link(2, 'a'), link(1, 'b')],
      [link(0, 'a')],
      [link(1, 'a'), { ...link(2, 'b'), ownerId: 'user-b' }],
      [link(1, 'a'), { ...link(2, 'b'), sig: 'short' }],
      [link(1, 'a'), 'link'],
      'chain',
    ]) {
      expect(sanitizeOwnerChain(chain)).toEqual([]);
    }
  });
});

describe('ownerSteps', () => {
  const chain = [link(1, 'b'), link(2, 'c')];
  const from = { ownerId: key('a'), gen: 0 };

  it('needs no signature for the owner it starts from', () => {
    expect(ownerSteps('s', from, [], key('a'))).toEqual([]);
  });

  it('checks newer links even when they end at the owner it starts from', () => {
    expect(ownerSteps('s', from, [link(1, 'b'), link(2, 'a')], key('a'))).toEqual([
      { signer: key('a'), message: ownerStatement('s', 1, key('b')), sig: SIG },
      { signer: key('b'), message: ownerStatement('s', 2, key('a')), sig: SIG },
    ]);
    expect(ownerSteps('s', from, chain, key('a'))).toBeNull();
  });

  it('names each link after the start with the owner who had to sign it', () => {
    expect(ownerSteps('s', from, chain, key('c'))).toEqual([
      { signer: key('a'), message: ownerStatement('s', 1, key('b')), sig: SIG },
      { signer: key('b'), message: ownerStatement('s', 2, key('c')), sig: SIG },
    ]);
    expect(ownerSteps('s', { ownerId: key('b'), gen: 1 }, chain, key('c'))).toEqual([{ signer: key('b'), message: ownerStatement('s', 2, key('c')), sig: SIG }]);
  });

  it('cannot get there across a gap, or to an owner the chain does not end at', () => {
    expect(ownerSteps('s', from, chain.slice(1), key('c'))).toBeNull();
    expect(ownerSteps('s', from, chain, key('b'))).toBeNull();
    expect(ownerSteps('s', from, [], key('b'))).toBeNull();
  });
});
