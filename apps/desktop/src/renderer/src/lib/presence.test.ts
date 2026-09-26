import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readPresence, resetPresence, subscribePresence, writePresence } from './presence';

beforeEach(() => resetPresence());

describe('presence store', () => {
  it('notifies on a change only, and not after unsubscribing', () => {
    const listener = vi.fn();
    const unsubscribe = subscribePresence(listener);

    writePresence((prev) => prev);
    expect(listener).not.toHaveBeenCalled();

    const before = readPresence();
    writePresence((prev) => ({ ...prev, status: 'connecting' }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readPresence()).not.toBe(before);
    expect(readPresence()).toBe(readPresence());

    unsubscribe();
    writePresence((prev) => ({ ...prev, status: 'connected' }));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
