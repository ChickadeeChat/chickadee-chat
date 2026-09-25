import { useSetting } from '../../hooks/useSetting';
import { SegmentedRow } from './SegmentedRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { SettingsSection } from './SettingsSection';
import { SELF_COLOR } from '../../lib/userColors';
import { DEFAULTS } from '../../lib/settings';
import { ColorPicker } from '../ColorPicker';
import { ROWS } from './settingsRows';

export function UiTab(): React.JSX.Element {
  const [uiAccentColor, onChangeUiAccentColor] = useSetting('uiAccentColor');
  const [chatPosition, onChangeChatPosition] = useSetting('chatPosition');
  const [hideSpaceBanner, onChangeHideSpaceBanner] = useSetting('hideSpaceBanner');
  const [alwaysShowSharedFolderButton, onChangeAlwaysShowSharedFolderButton] = useSetting('alwaysShowSharedFolderButton');
  const [motionPreference, onChangeMotionPreference] = useSetting('motionPreference');
  const [soundboardPosition, onChangeSoundboardPosition] = useSetting('soundboardPosition');
  const [swapSidePanels, onChangeSwapSidePanels] = useSetting('swapSidePanels');
  const [theme, onChangeTheme] = useSetting('theme');
  const [uiScale, onChangeUiScale] = useSetting('uiScale');
  const [useSpaceUiAccentColor, onChangeUseSpaceUiAccentColor] = useSetting('useSpaceUiAccentColor');
  // Only one panel can be innermost on a given side, so the swap is meaningless
  // with one on each — say so by disabling it rather than letting it look broken.
  const sameSide = chatPosition === soundboardPosition;
  return (
    <>
      <SettingsSection id="section-ui-appearance" />

      <SegmentedRow
        row={ROWS.theme}
        value={theme}
        onChange={onChangeTheme}
        options={[
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ]}
      />

      <ToggleRow
        row={ROWS.useSpaceUiAccentColor}
        value={useSpaceUiAccentColor}
        onChange={onChangeUseSpaceUiAccentColor}
      />

      <div>
        <div className="settings-row__label">
          <span>{ROWS.uiAccentColor.label}</span>
          <span className="hint">{ROWS.uiAccentColor.hint}</span>
        </div>
        <ColorPicker
          value={uiAccentColor || SELF_COLOR}
          onPick={onChangeUiAccentColor}
          onReset={() => onChangeUiAccentColor(SELF_COLOR)}
          fallback={SELF_COLOR}
          label="UI accent color"
        />
      </div>

      <hr className="settings-divider" />
      <SettingsSection id="section-ui-display" />

      <SliderRow
        row={ROWS.uiScale}
        constrained
        slider={{
          min: 0.8,
          max: 1.5,
          step: 0.1,
          value: uiScale,
          onChange: onChangeUiScale,
          markers: [0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5],
          labels: [
            { value: 0.8, text: '80%' },
            { value: 1.0, text: '100%' },
            { value: 1.2, text: '120%' },
            { value: 1.5, text: '150%' },
          ],
          defaultValue: DEFAULTS.uiScale,
          snapThreshold: 0.05,
          commitOnRelease: true,
        }}
      />

      <SegmentedRow
        row={ROWS.motionPreference}
        value={motionPreference}
        onChange={onChangeMotionPreference}
        options={[
          { value: 'system', label: 'System' },
          { value: 'full', label: 'Full' },
          { value: 'reduced', label: 'Reduced' },
        ]}
      />

      <ToggleRow
        row={ROWS.hideSpaceBanner}
        value={hideSpaceBanner}
        onChange={onChangeHideSpaceBanner}
      />

      <ToggleRow
        row={ROWS.alwaysShowSharedFolderButton}
        value={alwaysShowSharedFolderButton}
        onChange={onChangeAlwaysShowSharedFolderButton}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-ui-panels" />

      <SegmentedRow
        row={ROWS.chatPosition}
        value={chatPosition}
        onChange={onChangeChatPosition}
        options={[
          { value: 'left', label: 'Left' },
          { value: 'right', label: 'Right' },
        ]}
      />

      <SegmentedRow
        row={ROWS.soundboardPosition}
        value={soundboardPosition}
        onChange={onChangeSoundboardPosition}
        options={[
          { value: 'left', label: 'Left' },
          { value: 'right', label: 'Right' },
        ]}
      />

      <ToggleRow
        row={ROWS.swapSidePanels}
        hint={sameSide ? undefined : 'Only applies when both panels are docked on the same side.'}
        value={swapSidePanels}
        onChange={onChangeSwapSidePanels}
        disabled={!sameSide}
      />
    </>
  );
}
