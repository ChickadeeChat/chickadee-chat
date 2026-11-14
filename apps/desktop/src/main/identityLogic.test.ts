import { describe, expect, it } from 'vitest';
import { isIdentityKey } from '@chickadee/shared';
import { isIdentityPair, mintIdentity } from './identityLogic';

describe('the identity key pair', () => {
  it('mints a pair whose userId is an identity key', () => {
    const { userId, identitySeed } = mintIdentity();
    expect(isIdentityKey(userId)).toBe(true);
    expect(isIdentityPair(userId, identitySeed)).toBe(true);
  });

  it('refuses a key that is not the private half of the userId, and anything not shaped like one', () => {
    const a = mintIdentity();
    const b = mintIdentity();
    expect(isIdentityPair(a.userId, b.identitySeed)).toBe(false);
    expect(isIdentityPair('123e4567-e89b-12d3-a456-426614174000', a.identitySeed)).toBe(false);
    expect(isIdentityPair(a.userId, '')).toBe(false);
  });
});
