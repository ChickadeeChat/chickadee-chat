import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ settings: { startDeafened: true } as Record<string, unknown> }));
vi.mock('./settings', () => ({ readSetting: (key: string) => env.settings[key] }));

import { readDeafened, resetDeafened, subscribeDeafened, writeDeafened } from './deafen';

describe('the deafen store', () => {
  beforeEach(() => {
    env.settings.startDeafened = true;
    resetDeafened();
  });

  it('starts from the Start deafened preference', () => {
    expect(readDeafened()).toBe(true);
  });

  it('notifies on a change only', () => {
    const heard = vi.fn();
    const stop = subscribeDeafened(heard);
    writeDeafened(true);
    expect(heard).not.toHaveBeenCalled();
    writeDeafened(false);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(readDeafened()).toBe(false);
    stop();
    writeDeafened(true);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
