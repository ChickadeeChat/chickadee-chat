import { describe, it, expect } from 'vitest';
import { SETTING_RESET_POLICY, defaultSettings, resetSettingsPatch } from './settings';
import type { PersistedSettings } from './settings';

const ALL_KEYS = Object.keys(defaultSettings()) as (keyof PersistedSettings)[];

describe('SETTING_RESET_POLICY', () => {
  it('covers every settings key, so a new one cannot be silently skipped', () => {
    // The whole point of the map: the hand-written reset this replaced missed
    // five preferences, and nothing could detect a missing line.
    for (const key of ALL_KEYS) {
      expect(SETTING_RESET_POLICY[key], `no reset policy for "${key}"`).toBeDefined();
    }
    expect(Object.keys(SETTING_RESET_POLICY).sort()).toEqual([...ALL_KEYS].sort());
  });

  it('resets the five preferences the old hand-written list forgot', () => {
    const patch = resetSettingsPatch();
    for (const key of [
      'outputVolume',
      'swapSidePanels',
      'autoAcceptEnabled',
      'rememberWindowBounds',
      'rememberRecentStatuses',
    ] as const) {
      expect(key in patch, `"${key}" is still skipped by reset`).toBe(true);
    }
  });

  it('preserves identity, Spaces and authored content', () => {
    const patch = resetSettingsPatch();
    for (const key of [
      'userId',
      'displayName',
      'avatarDataUrl',
      'accentColor',
      'spaces',
      'activeSpaceId',
      'lastGoodSignalingUrl',
      'removedSpaceIdentityTokens',
      'customEmojis',
      'peerVolumes',
      'peerScreenVolumes',
      'autoAcceptUsers',
      'trustedFolderViewers',
      'recentCustomStatuses',
    ] as const) {
      expect(key in patch, `reset must not touch "${key}"`).toBe(false);
    }
  });

  it('stops sharing a folder, the safe direction for a reset', () => {
    const patch = resetSettingsPatch();
    expect(patch.sharedFolderEnabled).toBe(false);
    expect(patch.sharedFolderSpaces).toEqual({});
  });

  it('every reset key carries its schema default', () => {
    const defaults = defaultSettings();
    const patch = resetSettingsPatch() as Record<string, unknown>;
    for (const key of ALL_KEYS) {
      if (SETTING_RESET_POLICY[key] === 'reset') {
        expect(patch[key]).toEqual(defaults[key]);
      }
    }
  });

  it('applying the patch leaves preserved values untouched', () => {
    const current: PersistedSettings = {
      ...defaultSettings(),
      userId: 'u-123',
      displayName: 'Ash',
      sfxVolume: 0.9,
      uiScale: 1.4,
    };
    const next = { ...current, ...resetSettingsPatch() };
    expect(next.userId).toBe('u-123');
    expect(next.displayName).toBe('Ash');
    expect(next.sfxVolume).toBe(defaultSettings().sfxVolume);
    expect(next.uiScale).toBe(defaultSettings().uiScale);
  });
});
