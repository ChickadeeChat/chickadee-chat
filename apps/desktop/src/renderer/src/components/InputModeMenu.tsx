import { Settings } from 'lucide-react';
import { thresholdToPct, pctToThreshold } from '../lib/audioGate';
import { DEFAULTS } from '../lib/settings';
import { KeybindControl } from './KeybindControl';
import { useKeybindConflicts } from '../hooks/useKeybindConflicts';
import { ChevronMenu } from './ChevronMenu';
import { SettingsSlider } from './SettingsSlider';

interface InputModeMenuProps {
  inputMode: 'voice' | 'ptt';
  onSwitchMode: (mode: 'voice' | 'ptt') => void;
  pttMode: 'hold' | 'toggle';
  onChangePttMode: (mode: 'hold' | 'toggle') => void;
  pushToTalkKey: string;
  onChangePushToTalkKey: (k: string) => void;
  vadThreshold: number;
  onChangeVadThreshold: (v: number) => void;
  vadReleaseMs: number;
  onChangeVadReleaseMs: (ms: number) => void;
  onOpenVoiceSettings: () => void;
  onClose: () => void;
  anchorRect: DOMRect;
}

const MODE_LABELS: Record<'voice' | 'ptt', string> = {
  voice: 'Voice',
  ptt: 'Push-Talk',
};

export function InputModeMenu({
  inputMode,
  onSwitchMode,
  pttMode,
  onChangePttMode,
  pushToTalkKey,
  onChangePushToTalkKey,
  vadThreshold,
  onChangeVadThreshold,
  vadReleaseMs,
  onChangeVadReleaseMs,
  onOpenVoiceSettings,
  onClose,
  anchorRect,
}: InputModeMenuProps): React.JSX.Element {
  const conflictFor = useKeybindConflicts();
  const vadPct = thresholdToPct(vadThreshold);

  return (
    <ChevronMenu anchorRect={anchorRect} onClose={onClose} width={280} className="audio-menu menu-surface" snapToControlBar={true}>
        <div className="seg-group" style={{ marginBottom: 'var(--s-2)' }}>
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

        {inputMode === 'ptt' && (
          <KeybindControl
            mode={pttMode}
            onChangeMode={onChangePttMode}
            value={pushToTalkKey}
            onChange={onChangePushToTalkKey}
            clearLabel="Push-to-talk keybind"
            modeLabel="PTT Mode"
            conflict={conflictFor('pushToTalkKey')}
          />
        )}

        {inputMode === 'voice' && (
          <>
            <div className="label">Threshold — {vadPct}%</div>
            <SettingsSlider
              min={0}
              max={100}
              step={1}
              value={vadPct}
              onChange={(pct) => onChangeVadThreshold(pctToThreshold(pct))}
              markers={[0, 50, 100]}
              labels={[
                { value: 0, text: 'Low' },
                { value: 50, text: 'Medium' },
                { value: 100, text: 'High' },
              ]}
              defaultValue={thresholdToPct(DEFAULTS.vadThreshold)}
              snapThreshold={1.5}
            />

            <div className="label" style={{ marginTop: 'var(--s-2)' }}>
              Voice hold time — {vadReleaseMs} ms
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

        <hr className="audio-menu__divider" />
        <button className="audio-menu__settings-link" onClick={onOpenVoiceSettings}>
          <Settings size={11} />
          Voice Settings
        </button>
    </ChevronMenu>
  );
}
