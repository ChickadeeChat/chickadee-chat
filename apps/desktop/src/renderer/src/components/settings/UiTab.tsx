import { SETTING_RANGES } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
import { SegmentedRow } from './SegmentedRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { SettingsCard } from './SettingsCard';
import { DEFAULT_UI_ACCENT, UI_ACCENT_COLORS } from '../../lib/userColors';
import { ColorPicker } from '../ColorPicker';
import { ROWS } from './settingsRows';

export function UiTab(): React.JSX.Element {
  const [uiAccentColor, onChangeUiAccentColor] = useSetting('uiAccentColor');
  return (
    <>
      <SettingsCard id="section-ui-appearance">
        <SegmentedRow
          row={ROWS.theme}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Day' },
            { value: 'dark', label: 'Night' },
            { value: 'void', label: 'Void' },
          ]}
        />

        <SegmentedRow
          row={ROWS.cornerStyle}
          options={[
            { value: 'square', label: 'Square' },
            { value: 'sharp', label: 'Sharp' },
            { value: 'default', label: 'Default' },
            { value: 'round', label: 'Round' },
          ]}
        />

        <SegmentedRow
          row={ROWS.uiFont}
          options={[
            { value: 'outfit', label: 'Outfit' },
            { value: 'system', label: 'System' },
          ]}
        />

        <ToggleRow
          row={ROWS.useSpaceUiAccentColor}
        />

        <div>
          <div className="settings-row__label">
            <span>{ROWS.uiAccentColor.label}</span>
            <span className="hint">{ROWS.uiAccentColor.hint}</span>
          </div>
          <ColorPicker
            value={uiAccentColor || DEFAULT_UI_ACCENT}
            onPick={onChangeUiAccentColor}
            onReset={() => onChangeUiAccentColor('')}
            presets={UI_ACCENT_COLORS}
            label="UI accent color"
          />
        </div>
      </SettingsCard>

      <SettingsCard id="section-ui-display">
        <SliderRow
          row={ROWS.uiScale}
          slider={{
            min: SETTING_RANGES.uiScale[0],
            max: SETTING_RANGES.uiScale[1],
            step: 0.1,
            markers: [0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5],
            labels: [
              { value: 0.8, text: '80%' },
              { value: 1.0, text: '100%' },
              { value: 1.2, text: '120%' },
              { value: 1.5, text: '150%' },
            ],
            snapThreshold: 0.05,
            commitOnRelease: true,
          }}
        />

        <SegmentedRow
          row={ROWS.motionPreference}
          options={[
            { value: 'system', label: 'System' },
            { value: 'full', label: 'Full' },
            { value: 'reduced', label: 'Reduced' },
          ]}
        />

        <SegmentedRow
          row={ROWS.timeFormat}
          options={[
            { value: 'system', label: 'System' },
            { value: '12h', label: '12-hour' },
            { value: '24h', label: '24-hour' },
          ]}
        />

        <ToggleRow
          row={ROWS.hideSpaceBanner}
        />

        <ToggleRow
          row={ROWS.alwaysShowSharedFolderButton}
        />
      </SettingsCard>

      <SettingsCard id="section-ui-layout" wide>
        <SegmentedRow
          row={ROWS.sidebarSide}
          options={[
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
          ]}
        />

        <SegmentedRow
          row={ROWS.sidebarDensity}
          options={[
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'dense', label: 'Dense' },
          ]}
        />

        <SegmentedRow
          row={ROWS.controlBarSide}
          options={[
            { value: 'bottom', label: 'Bottom' },
            { value: 'top', label: 'Top' },
          ]}
        />

        <ToggleRow row={ROWS.showOwnTile} />

        <ToggleRow row={ROWS.showNonVideoTiles} />
      </SettingsCard>
    </>
  );
}
