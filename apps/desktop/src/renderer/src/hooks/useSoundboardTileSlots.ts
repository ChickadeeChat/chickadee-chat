import { useMemo } from 'react';
import { normalizePositionColors } from '../lib/soundboardPositions';
import { readSetting, writeSetting } from '../lib/settings';
import { useSetting } from './useSetting';

/**
 * Whether soundboard tiles show their icon and their label, as the panel and
 * Settings both read it. A trigger key goes in the icon's slot or the label's, so
 * that slot is forced on for as long as it does.
 *
 * DERIVED rather than written through, which is what makes it revert on its own:
 * the stored preference is untouched underneath, so going back to Off restores
 * exactly what the user had, with no remembered-previous-value state to keep in
 * sync. Settings disables a forced row's writer, so the stored value can't drift
 * out from under the derivation.
 */
export function useSoundboardTileSlots() {
  const [iconsEnabled, setIconsEnabled] = useSetting('soundboardIconsEnabled');
  const [labelsEnabled, setLabelsEnabled] = useSetting('soundboardLabelsEnabled');
  const [keybindDisplay] = useSetting('soundboardKeybindDisplay');
  const iconsForced = keybindDisplay === 'icon';
  const labelsForced = keybindDisplay === 'label';
  return {
    icons: iconsEnabled || iconsForced,
    labels: labelsEnabled || labelsForced,
    iconsForced,
    labelsForced,
    setIconsEnabled,
    setLabelsEnabled,
  };
}

/**
 * Per-POSITION tile colours while the user colours by position, else null: null
 * IS clip mode, which is why the two settings collapse into ONE value. The
 * manifest keys its memo on it, so a mode flip and a colour edit both move it.
 */
export function usePositionColors(): readonly string[] | null {
  const [source] = useSetting('soundboardColorSource');
  const [raw] = useSetting('soundboardPositionColors');
  return useMemo(() => (source === 'position' ? normalizePositionColors(raw) : null), [source, raw]);
}

// Normalized first, as the binding writers are: mapping over a short stored list would drop a write past its end.
export function setPositionColor(position: number, color: string | null): void {
  writeSetting(
    'soundboardPositionColors',
    normalizePositionColors(readSetting('soundboardPositionColors')).map((c, i) => (i === position ? (color ?? '') : c)),
  );
}
