// @vitest-environment jsdom
import { renderHook, act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { joinRoom, leaveRoom, resetCurrentRoom } from './currentRoom';
import { useRoomFeatureOff } from './roomFeatures';
import { writeSettings } from './settings';

const space = (featuresOff?: ('chat' | 'reactions' | 'soundboard')[]) => ({
  id: 's',
  name: 'S',
  rooms: [{ id: 'general', label: 'General', icon: 'i', featuresOff }, { id: 'quiet', label: 'Quiet', icon: 'i' }],
});

describe('useRoomFeatureOff', () => {
  beforeEach(() => {
    writeSettings({ spaces: [space(['chat'])], activeSpaceId: 's' });
    joinRoom('general');
  });

  afterEach(() => {
    cleanup();
    resetCurrentRoom();
  });

  it('is off when the current room lists the feature', () => {
    expect(renderHook(() => useRoomFeatureOff('chat')).result.current).toBe(true);
  });

  it('is on when it does not', () => {
    expect(renderHook(() => useRoomFeatureOff('reactions')).result.current).toBe(false);
    act(() => void joinRoom('quiet'));
    expect(renderHook(() => useRoomFeatureOff('chat')).result.current).toBe(false);
  });

  it('is false in the lobby', () => {
    act(() => leaveRoom());
    expect(renderHook(() => useRoomFeatureOff('chat')).result.current).toBe(false);
  });

  it('follows a change to the room in the Space record', () => {
    const { result } = renderHook(() => useRoomFeatureOff('reactions'));
    expect(result.current).toBe(false);
    act(() => writeSettings({ spaces: [space(['reactions'])] }));
    expect(result.current).toBe(true);
    act(() => writeSettings({ spaces: [space()] }));
    expect(result.current).toBe(false);
  });
});
