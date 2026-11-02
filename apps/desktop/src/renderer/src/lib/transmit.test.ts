import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readMicTransmitting,
  readTransmitting,
  resetTransmitting,
  subscribeTransmitting,
  writeTransmitting,
  writeVoicedTransmit,
} from './transmit';

afterEach(resetTransmitting);

describe('transmitting', () => {
  it('is the mic part or the voiced part, and the mic part reads alone', () => {
    writeVoicedTransmit(true);
    expect(readTransmitting()).toBe(true);
    expect(readMicTransmitting()).toBe(false);

    writeTransmitting(true);
    writeVoicedTransmit(false);
    expect(readTransmitting()).toBe(true);
    expect(readMicTransmitting()).toBe(true);

    writeTransmitting(false);
    expect(readTransmitting()).toBe(false);
  });

  it('notifies on an edge of either part and not on a repeat', () => {
    const seen = vi.fn();
    const off = subscribeTransmitting(seen);
    writeTransmitting(true);
    writeTransmitting(true);
    writeVoicedTransmit(true);
    writeVoicedTransmit(true);
    expect(seen).toHaveBeenCalledTimes(2);
    off();
    writeTransmitting(false);
    expect(seen).toHaveBeenCalledTimes(2);
  });
});
