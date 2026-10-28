import { describe, expect, it } from 'vitest';
import { combineVerifyResults } from './verifySpace';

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
