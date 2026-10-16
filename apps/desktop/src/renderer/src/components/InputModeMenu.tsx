import { Settings } from 'lucide-react';
import { thresholdToPct, pctToThreshold } from '../lib/audioGate';
import { KEYBIND_LABELS } from '../lib/keybindConflicts';
import { DEFAULTS } from '../lib/settings';
import { KeybindControl } from './KeybindControl';
import { useKeybindConflicts } from '../hooks/useKeybindConflicts';
import { useSetting } from '../hooks/useSetting';
import { ChevronMenu } from './ChevronMenu';
import { SettingsSlider } from './SettingsSlider';
import { UnifiedSensitivitySlider } from './settings/UnifiedSensitivitySlider';

interface InputModeMenuProps {
  onOpenVoiceSettings: () => void;
  onClose: () => void;
  anchorRect: DOMRect;
}

const MODE_LABELS: Record<'voice' | 'ptt', string> = {
  voice: 'Voice',
  ptt: 'Push-Talk',
};

export function InputModeMenu({
  onOpenVoiceSettings,
  onClose,
  anchorRect,
}: InputModeMenuProps): React.JSX.Element {
  const [inputMode, onSwitchMode] = useSetting('inputMode');
  const [pttMode, onChangePttMode] = useSetting('pttMode');
  const [pushToTalkKey, onChangePushToTalkKey] = useSetting('pushToTalkKey');
  const [vadThreshold, onChangeVadThreshold] = useSetting('vadThreshold');
  const [vadReleaseMs, onChangeVadReleaseMs] = useSetting('vadReleaseMs');
  const conflictFor = useKeybindConflicts();
  const vadPct = thresholdToPct(vadThreshold);

  return (
    <ChevronMenu anchorRect={anchorRect} onClose={onClose} width={236} className="audio-menu menu-surface" snapToControlBar={true}>
        <div className="audio-menu__head">
          <div className="seg-group">
            {(['voice', 'ptt'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`seg-btn${inputMode === m ? ' seg-btn--active' : ''}`}
                onClick={() => onSwitchMode(m)}
              >
                {MODE_LABELS[m]}
              </button>
            ))}
          </div>
          <button type="button" className="icon-btn" onClick={onOpenVoiceSettings} title="Voice settings" aria-label="Voice settings">
            <Settings size={14} />
          </button>
        </div>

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
            <UnifiedSensitivitySlider
              value={vadPct}
              onChange={(pct) => onChangeVadThreshold(pctToThreshold(pct))}
            />

            <div className="label audio-menu__value-label" style={{ marginTop: 'var(--s-2)' }}>
              <span>Voice hold time</span>
              <span>{vadReleaseMs} ms</span>
            </div>
            <SettingsSlider
              value={vadReleaseMs}
              onChange={onChangeVadReleaseMs}
              snapValues={[100, 250, 500, 750, 1000, 1500, 2000, 2500, 3000]}
              labels={[
                { value: 100, text: 'Short' },
                { value: 1000, text: 'Medium' },
                { value: 3000, text: 'Long' },
              ]}
              defaultValue={DEFAULTS.vadReleaseMs}
            />
          </>
        )}
    </ChevronMenu>
  );
}
