import { thresholdToPct } from '../lib/audioGate';
import { KEYBIND_LABELS } from '../lib/keybindConflicts';
import { INPUT_MODE_LABELS } from '../lib/inputModes';
import { KeybindControl } from './KeybindControl';
import { useKeybindConflicts } from '../hooks/useKeybindConflicts';
import { useSetting } from '../hooks/useSetting';
import { BarMenu } from './BarMenu';
import { HoldTimeSlider } from './settings/audioSliders';
import { UnifiedSensitivitySlider } from './settings/UnifiedSensitivitySlider';

interface InputModeMenuProps {
  onClose: () => void;
  anchorRect: DOMRect;
}

export function InputModeMenu({
  onClose,
  anchorRect,
}: InputModeMenuProps): React.JSX.Element {
  const [inputMode, onSwitchMode] = useSetting('inputMode');
  const [pttMode, onChangePttMode] = useSetting('pttMode');
  const [pushToTalkKey, onChangePushToTalkKey] = useSetting('pushToTalkKey');
  const [vadThreshold] = useSetting('vadThreshold');
  const [vadReleaseMs] = useSetting('vadReleaseMs');
  const conflictFor = useKeybindConflicts();
  const vadPct = thresholdToPct(vadThreshold);

  return (
    <BarMenu
      anchorRect={anchorRect}
      onClose={onClose}
      settingsTab="audio"
      head={
        <div className="seg-group">
          {(['voice', 'ptt'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`seg-btn${inputMode === m ? ' seg-btn--active' : ''}`}
              onClick={() => onSwitchMode(m)}
            >
              {INPUT_MODE_LABELS[m]}
            </button>
          ))}
        </div>
      }
    >

        {inputMode === 'ptt' && (
          <KeybindControl
            mode={pttMode}
            onChangeMode={onChangePttMode}
            value={pushToTalkKey}
            onChange={onChangePushToTalkKey}
            clearLabel={`${KEYBIND_LABELS.pushToTalkKey} keybind`}
            modeLabel="PTT mode"
            conflict={conflictFor('pushToTalkKey')}
          />
        )}

        {inputMode === 'voice' && (
          <>
            <div className="label audio-menu__value-label">
              <span>Voice threshold</span>
              <span>{vadPct}%</span>
            </div>
            <UnifiedSensitivitySlider />

            <div className="label audio-menu__value-label" style={{ marginTop: 'var(--s-2)' }}>
              <span>Voice hold time</span>
              <span>{vadReleaseMs} ms</span>
            </div>
            <HoldTimeSlider />
          </>
        )}
    </BarMenu>
  );
}
