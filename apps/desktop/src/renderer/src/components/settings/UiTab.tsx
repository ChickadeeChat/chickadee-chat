import { SegmentedRow } from './SegmentedRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import type { SettingsModalProps } from './types';

type UiTabProps = Pick<
  SettingsModalProps,
  | 'theme' | 'onChangeTheme'
  | 'motionPreference' | 'onChangeMotionPreference'
  | 'hideSpaceBanner' | 'onChangeHideSpaceBanner'
  | 'uiScale' | 'onChangeUiScale'
  | 'sidebarWidthScale' | 'onChangeSidebarWidthScale'
  | 'chatPosition' | 'onChangeChatPosition'
  | 'soundboardPosition' | 'onChangeSoundboardPosition'
  | 'swapSidePanels' | 'onChangeSwapSidePanels'
>;

export function UiTab({
  theme,
  onChangeTheme,
  motionPreference,
  onChangeMotionPreference,
  hideSpaceBanner,
  onChangeHideSpaceBanner,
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
