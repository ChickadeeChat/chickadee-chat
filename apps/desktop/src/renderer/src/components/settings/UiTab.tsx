import { useSetting } from '../../hooks/useSetting';
import { SegmentedRow } from './SegmentedRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { SettingsCard } from './SettingsCard';
import { SELF_COLOR } from '../../lib/userColors';
import { DEFAULTS } from '../../lib/settings';
import { ColorPicker } from '../ColorPicker';
import { ROWS } from './settingsRows';

export function UiTab(): React.JSX.Element {
  const [uiAccentColor, onChangeUiAccentColor] = useSetting('uiAccentColor');
  const [hideSpaceBanner, onChangeHideSpaceBanner] = useSetting('hideSpaceBanner');
  const [alwaysShowSharedFolderButton, onChangeAlwaysShowSharedFolderButton] = useSetting('alwaysShowSharedFolderButton');
  const [motionPreference, onChangeMotionPreference] = useSetting('motionPreference');
  const [sidebarSide, onChangeSidebarSide] = useSetting('sidebarSide');
  const [controlBarSide, onChangeControlBarSide] = useSetting('controlBarSide');
  const [theme, onChangeTheme] = useSetting('theme');
  const [uiScale, onChangeUiScale] = useSetting('uiScale');
  const [useSpaceUiAccentColor, onChangeUseSpaceUiAccentColor] = useSetting('useSpaceUiAccentColor');
  return (
    <>
      <SettingsCard id="section-ui-appearance">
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
      </SettingsCard>

      <SettingsCard id="section-ui-display">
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
      </SettingsCard>

      <SettingsCard id="section-ui-layout" wide>
        <SegmentedRow
          row={ROWS.sidebarSide}
          value={sidebarSide}
          onChange={onChangeSidebarSide}
          options={[
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
          ]}
        />

        <SegmentedRow
          row={ROWS.controlBarSide}
          value={controlBarSide}
          onChange={onChangeControlBarSide}
          options={[
            { value: 'bottom', label: 'Bottom' },
            { value: 'top', label: 'Top' },
          ]}
        />
      </SettingsCard>
    </>
  );
}
