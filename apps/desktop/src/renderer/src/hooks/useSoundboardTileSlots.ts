import { useSetting } from './useSetting';

/**
 * Whether soundboard tiles show their icon and their label, as App's panel and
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
