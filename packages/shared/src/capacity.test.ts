import { describe, expect, it } from 'vitest';
import { MAX_PEERS_HYBRID, clampRoomUserLimit, roomCapacity } from './capacity';

describe('clampRoomUserLimit', () => {
  it('keeps a whole number from 2 up to one below the mesh cap', () => {
    expect(clampRoomUserLimit(2)).toBe(2);
    expect(clampRoomUserLimit(MAX_PEERS_HYBRID - 1)).toBe(MAX_PEERS_HYBRID - 1);
  });

  it('reads anything else as no limit rather than clamping it into range', () => {
    for (const value of [1, 0, -3, MAX_PEERS_HYBRID, 20, 2.5, Number.NaN, '3', null, undefined, {}]) {
      expect(clampRoomUserLimit(value)).toBeUndefined();
    }
  });
});

describe('roomCapacity', () => {
  it('is the mesh cap for a room with no limit, or no room record at all', () => {
    expect(roomCapacity({})).toBe(MAX_PEERS_HYBRID);
    expect(roomCapacity(undefined)).toBe(MAX_PEERS_HYBRID);
  });

  it("is the room's own limit when it has a valid one", () => {
    expect(roomCapacity({ userLimit: 2 })).toBe(2);
  });

  it('never trusts a malformed limit off the wire', () => {
    expect(roomCapacity({ userLimit: 1 })).toBe(MAX_PEERS_HYBRID);
    expect(roomCapacity({ userLimit: 99 })).toBe(MAX_PEERS_HYBRID);
  });
});
