import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfigFromEnv } from './config';

afterEach(() => vi.unstubAllEnvs());

describe('CHICKADEE_TRUST_PROXY', () => {
  it('trusts the proxy header unless told not to', () => {
    expect(loadConfigFromEnv().trustProxy).toBe(true);
    for (const off of ['false', 'FALSE', '0']) {
      vi.stubEnv('CHICKADEE_TRUST_PROXY', off);
      expect(loadConfigFromEnv().trustProxy, off).toBe(false);
    }
    vi.stubEnv('CHICKADEE_TRUST_PROXY', 'true');
    expect(loadConfigFromEnv().trustProxy).toBe(true);
  });
});
