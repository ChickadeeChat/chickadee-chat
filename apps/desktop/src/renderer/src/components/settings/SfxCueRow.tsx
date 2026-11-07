import { FolderOpen, Play, RotateCcw, Square } from 'lucide-react';
import { useCustomSfx } from '../../hooks/useCustomSfx';
import { useSetting } from '../../hooks/useSetting';
import { chooseCustomSfx, previewCustomSfx, resetCustomSfx, stopCustomSfxPreview } from '../../lib/customSfx';
import { SETTING_TO_SLOT, type CueSettingKey } from '../../lib/sfx';
import { Toggle } from './Toggle';
import { SettingsRow } from './SettingsRow';
import type { ROWS } from './settingsRows';

/**
 * A ToggleRow for one customizable SFX cue group, with "Choose file" /
 * "Preview" / "Reset" icon buttons before the toggle:
 * Preview/Reset only appear once a custom sound is set for this slot, and
 * Preview turns into Stop while it sounds. The
 * row's id is the group's toggle, and the slot follows from it.
 */
export function SfxCueRow({ row }: { row: (typeof ROWS)[CueSettingKey] }): React.JSX.Element {
  const [value, onChange] = useSetting(row.id);
  const [sfxEnabled] = useSetting('sfxEnabled');
  const slot = SETTING_TO_SLOT[row.id];
  const custom = useCustomSfx();
  const hasCustom = custom.slots.includes(slot);
  const busy = custom.busy === slot;
  const previewing = custom.previewing === slot;
  const disabled = !sfxEnabled;
  const { label } = row;
  return (
    <SettingsRow row={row} disabled={disabled}>
      <div className="sfx-cue-actions">
      <button
        className="icon-btn"
        title="Choose a custom sound"
        aria-label={`Choose a custom sound for ${label}`}
        onClick={() => chooseCustomSfx(slot)}
        disabled={disabled || busy}
      >
        <FolderOpen size={14} />
      </button>
      {hasCustom && (
        <>
          <button
            className="icon-btn"
            title={previewing ? 'Stop preview' : 'Preview'}
            aria-label={previewing ? `Stop preview of the custom sound for ${label}` : `Preview the custom sound for ${label}`}
            onClick={() => (previewing ? stopCustomSfxPreview() : previewCustomSfx(slot))}
            disabled={disabled && !previewing}
          >
            {previewing ? <Square size={14} /> : <Play size={14} />}
          </button>
          <button
            className="icon-btn"
            title="Reset to default sound"
            aria-label={`Reset ${label} to the default sound`}
            onClick={() => resetCustomSfx(slot)}
            disabled={disabled}
          >
            <RotateCcw size={14} />
          </button>
        </>
      )}
      </div>
      <Toggle on={value} onClick={() => onChange(!value)} />
    </SettingsRow>
  );
}
