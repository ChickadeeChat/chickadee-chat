import { Settings } from 'lucide-react';
import { thresholdToPct, pctToThreshold } from '../lib/audioGate';
import { KeybindControl } from './KeybindControl';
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
  onOpenVoiceSettings,
  onClose,
  anchorRect,
}: InputModeMenuProps): React.JSX.Element {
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
          />
        )}

        {inputMode === 'voice' && (
          <div style={{ padding: '0 var(--s-3) var(--s-3)' }}>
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
              snapThreshold={1.5}
            />
          </div>
        )}

        <hr className="audio-menu__divider" />
        <button className="audio-menu__settings-link" onClick={onOpenVoiceSettings}>
          <Settings size={11} />
          Voice Settings
        </button>
    </ChevronMenu>
  );
}
