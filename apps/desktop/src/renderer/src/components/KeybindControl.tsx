import { CircleAlert } from 'lucide-react';
import { KeybindRow } from './KeybindRow';
import { SegmentedGroup } from './SegmentedGroup';

/**
 * Side-by-side Hold/Toggle mode (left) + key capture (right), used in the room
 * chevron menus for PTT, Mute, and Deafen so they match the Settings keybind UI.
 */
export function KeybindControl({
  mode,
  onChangeMode,
  value,
  onChange,
  clearLabel,
  modeLabel = 'Mode',
  conflict,
}: {
  mode: 'hold' | 'toggle';
  onChangeMode: (m: 'hold' | 'toggle') => void;
  value: string;
  onChange: (k: string) => void;
  clearLabel?: string;
  modeLabel?: string;
  conflict?: string;
}): React.JSX.Element {
  return (
    <div className="kb-control">
      <div className="kb-control__col">
        <div className="label">{modeLabel}</div>
        <SegmentedGroup
          value={mode}
          onChange={onChangeMode}
          options={[
            { value: 'hold', label: 'Hold' },
            { value: 'toggle', label: 'Toggle' },
          ]}
        />
      </div>
      <div className="kb-control__col kb-control__col--key">
        <div className="label">Keybinding</div>
        <KeybindRow value={value} onChange={onChange} clearLabel={clearLabel} />
      </div>
      {conflict && <span className="keybind-row__conflict"><CircleAlert size={12} className="danger-mark" aria-hidden />{conflict}</span>}
    </div>
  );
}
