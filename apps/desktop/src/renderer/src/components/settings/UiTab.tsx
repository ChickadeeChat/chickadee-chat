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
        />

        <SegmentedRow
          row={ROWS.cornerStyle}
        />

        <SegmentedRow
          row={ROWS.uiFont}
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
        />

        <SegmentedRow
          row={ROWS.timeFormat}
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
        />

        <SegmentedRow
          row={ROWS.sidebarDensity}
        />

        <SegmentedRow
          row={ROWS.controlBarSide}
        />

        <ToggleRow row={ROWS.showOwnTile} />

        <ToggleRow row={ROWS.showNonVideoTiles} />
      </SettingsCard>
    </>
  );
}
