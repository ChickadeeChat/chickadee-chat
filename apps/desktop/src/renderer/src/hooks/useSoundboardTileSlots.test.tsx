// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { readSetting, writeSettings } from '../lib/settings';
import { useSoundboardTileSlots } from './useSoundboardTileSlots';

describe('useSoundboardTileSlots', () => {
  it('forces on the slot a trigger key takes, without writing the stored preference', () => {
    writeSettings({ soundboardIconsEnabled: false, soundboardLabelsEnabled: false, soundboardKeybindDisplay: 'off' });
    const { result } = renderHook(() => useSoundboardTileSlots());
    expect(result.current).toMatchObject({ icons: false, labels: false, iconsForced: false, labelsForced: false });

    act(() => writeSettings({ soundboardKeybindDisplay: 'icon' }));
    expect(result.current).toMatchObject({ icons: true, labels: false, iconsForced: true, labelsForced: false });

    act(() => writeSettings({ soundboardKeybindDisplay: 'label' }));
    expect(result.current).toMatchObject({ icons: false, labels: true, iconsForced: false, labelsForced: true });

    // Back to Off restores exactly what was there, since nothing was written through.
    act(() => writeSettings({ soundboardKeybindDisplay: 'off' }));
    expect(result.current).toMatchObject({ icons: false, labels: false });
    expect(readSetting('soundboardIconsEnabled')).toBe(false);
    expect(readSetting('soundboardLabelsEnabled')).toBe(false);
  });
});
