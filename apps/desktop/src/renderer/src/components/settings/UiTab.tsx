import { SegmentedRow } from './SegmentedRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { SettingsSection } from './SettingsSection';
import { USER_COLORS, SELF_COLOR } from '../../lib/userColors';
import type { SettingsModalProps } from './types';

type UiTabProps = Pick<
  SettingsModalProps,
  | 'theme' | 'onChangeTheme'
  | 'uiAccentColor' | 'onChangeUiAccentColor'
  | 'useSpaceUiAccentColor' | 'onChangeUseSpaceUiAccentColor'
  | 'motionPreference' | 'onChangeMotionPreference'
  | 'hideSpaceBanner' | 'onChangeHideSpaceBanner'
  | 'tilePatternsEnabled' | 'onChangeTilePatternsEnabled'
  | 'tilePatternsMonochrome' | 'onChangeTilePatternsMonochrome'
  | 'uiScale' | 'onChangeUiScale'
  | 'sidebarWidthScale' | 'onChangeSidebarWidthScale'
  | 'chatPosition' | 'onChangeChatPosition'
  | 'soundboardPosition' | 'onChangeSoundboardPosition'
  | 'swapSidePanels' | 'onChangeSwapSidePanels'
>;

export function UiTab({
  theme,
  onChangeTheme,
  uiAccentColor,
  onChangeUiAccentColor,
  useSpaceUiAccentColor,
  onChangeUseSpaceUiAccentColor,
  motionPreference,
  onChangeMotionPreference,
  hideSpaceBanner,
  onChangeHideSpaceBanner,
  tilePatternsEnabled,
  onChangeTilePatternsEnabled,
  tilePatternsMonochrome,
  onChangeTilePatternsMonochrome,
  uiScale,
  onChangeUiScale,
  sidebarWidthScale,
  onChangeSidebarWidthScale,
  chatPosition,
  onChangeChatPosition,
  soundboardPosition,
  onChangeSoundboardPosition,
  swapSidePanels,
  onChangeSwapSidePanels,
}: UiTabProps): React.JSX.Element {
  // Only one panel can be innermost on a given side, so the swap is meaningless
  // with one on each — say so by disabling it rather than letting it look broken.
  const sameSide = chatPosition === soundboardPosition;
  return (
    <>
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
        hint="Follow the active Space’s custom UI accent color when set, or default to Blaze Orange."
        value={useSpaceUiAccentColor}
        onChange={onChangeUseSpaceUiAccentColor}
      />

      <SettingsSection id="section-ui-accent" title="UI Accent Color" />
      <span className="hint">
        Choose a custom accent color for the interface. Picking a color disables following the Space’s UI accent color.
      </span>
      <div className="accent-swatches">
        {USER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className={`accent-swatch${(uiAccentColor || SELF_COLOR).toLowerCase() === c.toLowerCase() ? ' accent-swatch--active' : ''}`}
            style={{ background: c }}
            onClick={() => onChangeUiAccentColor(c)}
            aria-label={`Use UI accent color ${c}`}
          />
        ))}
        {uiAccentColor && !USER_COLORS.some((c) => c.toLowerCase() === uiAccentColor.toLowerCase()) && (
          <button
            type="button"
            className="accent-swatch accent-swatch--active"
            style={{ background: uiAccentColor }}
            onClick={() => {}}
            aria-label={`Use custom UI accent color ${uiAccentColor}`}
          />
        )}
        <label
          className="accent-swatch accent-swatch--custom"
          aria-label="Pick a custom UI accent color"
        >
          +
          <input
            type="color"
            value={uiAccentColor || SELF_COLOR}
            onChange={(e) => onChangeUiAccentColor(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="seg-btn accent-reset"
          onClick={() => onChangeUiAccentColor(SELF_COLOR)}
        >
          Reset
        </button>
      </div>

      <hr className="settings-divider" />

      <SegmentedRow
        label="Motion"
        hint="Reduced keeps animations but removes the extra movement (drift, sway, overshoot). System follows Windows' animation-effects setting."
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
        hint="Show a compact, text-only space header instead of the banner photo."
        value={hideSpaceBanner}
        onChange={onChangeHideSpaceBanner}
      />

      <ToggleRow
        label="Tile backgrounds"
        hint="Show custom background patterns on participant tiles."
        value={tilePatternsEnabled}
        onChange={onChangeTilePatternsEnabled}
      />

      <ToggleRow
        label="Monochrome tile backgrounds"
        hint="Use a neutral color for background patterns instead of accent colors."
        value={tilePatternsMonochrome}
        onChange={onChangeTilePatternsMonochrome}
        disabled={!tilePatternsEnabled}
      />

      <SliderRow
        label="UI Scale Slider"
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
            { value: 1.0, text: '100% (Default)' },
            { value: 1.2, text: '120%' },
            { value: 1.5, text: '150%' },
          ],
          snapThreshold: 0.05,
          commitOnRelease: true,
        }}
      />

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
            ? 'Put the soundboard nearer the room, and chat on the outside.'
            : 'Only applies when both panels are docked on the same side.'
        }
        value={swapSidePanels}
        onChange={onChangeSwapSidePanels}
        disabled={!sameSide}
      />

      <SliderRow
        label="Sidebar Width Scale"
        hint="Sidebar width (100% - 200%)."
        constrained
        slider={{
          min: 1.0,
          max: 2.0,
          step: 0.05,
          value: sidebarWidthScale,
          onChange: onChangeSidebarWidthScale,
          markers: [1.0, 1.25, 1.5, 1.75, 2.0],
          labels: [
            { value: 1.0, text: '100% (Default)' },
            { value: 1.25, text: '125%' },
            { value: 1.5, text: '150%' },
            { value: 1.75, text: '175%' },
            { value: 2.0, text: '200%' },
          ],
          snapThreshold: 0.04,
          commitOnRelease: false,
        }}
      />
    </>
  );
}
