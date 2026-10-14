// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSetting, writeSetting } from './settings';
import { resetVolumes, setVolume, toggleMute, usePeerVolume } from './peerVolumes';

const playCue = vi.hoisted(() => vi.fn(() => true));
vi.mock('./sfx', () => ({ playCue }));

beforeEach(() => {
  writeSetting('peerVolumes', {});
  writeSetting('peerScreenVolumes', {});
  resetVolumes();
  playCue.mockClear();
});
afterEach(cleanup);

describe('setVolume', () => {
  it('writes the entry of its own kind', () => {
    setVolume('voice', 'u1', 1.5);
    setVolume('screen', 'u1', 0.25);
    expect(readSetting('peerVolumes')).toEqual({ u1: 1.5 });
    expect(readSetting('peerScreenVolumes')).toEqual({ u1: 0.25 });
  });
});

describe('toggleMute', () => {
  it('silences, then restores the level it replaced, even when they are not in the room', () => {
    setVolume('voice', 'u1', 1.5);
    toggleMute('voice', 'u1');
    expect(readSetting('peerVolumes').u1).toBe(0);
    toggleMute('voice', 'u1');
    expect(readSetting('peerVolumes').u1).toBe(1.5);
  });

  it('restores 1 when it never saw the pre-mute level', () => {
    writeSetting('peerVolumes', { u1: 0 });
    toggleMute('voice', 'u1');
    expect(readSetting('peerVolumes').u1).toBe(1);
  });

  it('remembers per kind and per user', () => {
    setVolume('voice', 'u1', 1.5);
    setVolume('screen', 'u1', 0.5);
    setVolume('voice', 'u2', 0.8);
    toggleMute('voice', 'u1');
    toggleMute('screen', 'u1');
    toggleMute('voice', 'u2');
    toggleMute('voice', 'u1');
    toggleMute('screen', 'u1');
    toggleMute('voice', 'u2');
    expect(readSetting('peerVolumes')).toEqual({ u1: 1.5, u2: 0.8 });
    expect(readSetting('peerScreenVolumes')).toEqual({ u1: 0.5 });
  });

  it('plays the mute cue on every voice toggle and none for screen', () => {
    toggleMute('voice', 'u1');
    toggleMute('voice', 'u1');
    expect(playCue).toHaveBeenCalledTimes(2);
    expect(playCue).toHaveBeenCalledWith('mute-other');
    toggleMute('screen', 'u1');
    expect(playCue).toHaveBeenCalledTimes(2);
  });
});

describe('resetVolumes', () => {
  it('empties both maps and forgets the remembered levels', () => {
    setVolume('voice', 'u1', 1.5);
    setVolume('screen', 'u1', 0.5);
    toggleMute('voice', 'u1');
    resetVolumes();
    expect(readSetting('peerVolumes')).toEqual({});
    expect(readSetting('peerScreenVolumes')).toEqual({});
    writeSetting('peerVolumes', { u1: 0 });
    toggleMute('voice', 'u1');
    expect(readSetting('peerVolumes').u1).toBe(1);
  });
});

describe('usePeerVolume', () => {
  it('follows an Import written from outside, for someone already present', () => {
    const { result } = renderHook(() => usePeerVolume('voice', 'u1'));
    expect(result.current).toBe(1);
    act(() => writeSetting('peerVolumes', { u1: 0.3 }));
    expect(result.current).toBe(0.3);
  });

  it('restores the previous level for someone who left while silenced', () => {
    const { result, unmount } = renderHook(() => usePeerVolume('voice', 'u1'));
    act(() => setVolume('voice', 'u1', 1.5));
    act(() => toggleMute('voice', 'u1'));
    expect(result.current).toBe(0);
    unmount();
    toggleMute('voice', 'u1');
    expect(readSetting('peerVolumes').u1).toBe(1.5);
  });
});
