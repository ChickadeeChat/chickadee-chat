import { useSetting } from '../../hooks/useSetting';
import { SegmentedRow } from './SegmentedRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { SettingsSection } from './SettingsSection';
import { SELF_COLOR } from '../../lib/userColors';
import { DEFAULTS } from '../../lib/settings';
import { ColorPicker } from '../ColorPicker';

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
      <SettingsSection id="section-ui-appearance" title="Appearance" />

      <SegmentedRow
        label="Theme"
        hint="Application color theme."
        value={theme}
        onChange={onChangeTheme}
        options={[
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ]}
      />

      <ToggleRow
        label="Use Space’s UI Accent Color"
        hint="Use the active Space's accent in the main window. Settings keeps your personal color."
        value={useSpaceUiAccentColor}
        onChange={onChangeUseSpaceUiAccentColor}
      />

      <div>
        <div className="settings-row__label">
          <span>UI Accent Color</span>
          <span className="hint">Your personal accent color, always applied in Settings.</span>
        </div>
        <ColorPicker
          value={uiAccentColor || SELF_COLOR}
          onPick={onChangeUiAccentColor}
          fallback={SELF_COLOR}
          label="UI accent color"
        >
          <button
            type="button"
            className="seg-btn accent-reset"
            onClick={() => onChangeUiAccentColor(SELF_COLOR)}
          >
            Reset
          </button>
        </ColorPicker>
      </div>

      <hr className="settings-divider" />
      <SettingsSection id="section-ui-display" title="Display & Motion" />

      <SliderRow
        label="UI Scale"
        hint="Adjust overall application size."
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
        label="Motion"
        hint="Reduced minimizes motion effects. System follows Windows animation settings."
        value={motionPreference}
        onChange={onChangeMotionPreference}
        options={[
          { value: 'system', label: 'System' },
          { value: 'full', label: 'Full' },
          { value: 'reduced', label: 'Reduced' },
        ]}
      />

      <ToggleRow
        label="Hide space banner image"
        hint="Show a compact, text-only space header, and drop the banner thumbnails from the space switcher."
        value={hideSpaceBanner}
        onChange={onChangeHideSpaceBanner}
      />

      <ToggleRow
        label="Always show shared folder buttons"
        hint="People sharing a folder with you keep a folder button on their row in USERS. Off shows it only on hover."
        value={alwaysShowSharedFolderButton}
        onChange={onChangeAlwaysShowSharedFolderButton}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-ui-panels" title="Side Panels" />

      <SegmentedRow
        label="Chat panel position"
        hint="Dock the room chat panel to the left or right of the room."
        value={chatPosition}
        onChange={onChangeChatPosition}
        options={[
          { value: 'left', label: 'Left' },
          { value: 'right', label: 'Right' },
        ]}
      />

      <SegmentedRow
        label="Soundboard panel position"
        hint="Dock the soundboard panel to the left or right of the room."
        value={soundboardPosition}
        onChange={onChangeSoundboardPosition}
        options={[
          { value: 'left', label: 'Left' },
          { value: 'right', label: 'Right' },
        ]}
      />

      <ToggleRow
        label="Swap Chat and Soundboard panels"
        hint={
          sameSide
            ? 'Swap position of panels.'
            : 'Only applies when both panels are docked on the same side.'
        }
        value={swapSidePanels}
        onChange={onChangeSwapSidePanels}
        disabled={!sameSide}
      />
    </>
  );
}
