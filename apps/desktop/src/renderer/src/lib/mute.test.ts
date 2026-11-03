import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ settings: { startMuted: true } as Record<string, unknown> }));
vi.mock('./settings', () => ({ readSetting: (key: string) => env.settings[key] }));

import { readMuted, resetMuted, subscribeMuted, writeMuted } from './mute';

describe('the mute store', () => {
  beforeEach(() => {
    env.settings.startMuted = true;
    resetMuted();
  });

  it('starts from the Start muteed preference', () => {
    expect(readMuted()).toBe(true);
  });

  it('notifies on a change only', () => {
    const heard = vi.fn();
    const stop = subscribeMuted(heard);
    writeMuted(true);
    expect(heard).not.toHaveBeenCalled();
    writeMuted(false);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(readMuted()).toBe(false);
    stop();
    writeMuted(true);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
