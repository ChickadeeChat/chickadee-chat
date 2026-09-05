import { useState } from 'react';
import { AvatarCropModal } from '../AvatarCropModal';
import { contrastInk } from '../../lib/userColors';
import { ColorPicker } from '../ColorPicker';
import { useSetting } from '../../hooks/useSetting';
import { SelectRow } from './SelectRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';
import { CustomStatusEditor } from '../CustomStatusEditor';
import type { SettingsModalProps } from './types';

type ProfileTabProps = Pick<
  SettingsModalProps,
  | 'avatarDataUrl'
  | 'selfColor'
  | 'onChangeAvatar'
  | 'accentColor'
  | 'onChangeAccent'
  | 'customStatus'
  | 'customStatusExpiresAt'
  | 'recentStatuses'
  | 'onRemoveRecentStatus'
  | 'onApplyCustomStatus'
  | 'rememberRecentStatuses'
  | 'onChangeRememberRecentStatuses'
> & {
  name: string;
  setName: (name: string) => void;
  commitName: () => void;
};

export function ProfileTab({
  name,
  setName,
  commitName,
  avatarDataUrl,
  selfColor,
  onChangeAvatar,
  accentColor,
  onChangeAccent,
  customStatus,
  customStatusExpiresAt,
  recentStatuses,
  onRemoveRecentStatus,
  onApplyCustomStatus,
  rememberRecentStatuses,
  onChangeRememberRecentStatuses,
}: ProfileTabProps): React.JSX.Element {
  const [cropOpen, setCropOpen] = useState(false);
  const [autoIdleMinutes, onChangeAutoIdleMinutes] = useSetting('autoIdleMinutes');

  return (
    <>
      <SettingsSection id="section-display-name" title="Display Name" />
      <label className="field">
        <input
          aria-label="Display name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && commitName()}
          maxLength={32}
          style={{ maxWidth: '240px' }}
        />
      </label>

      <hr className="settings-divider" />

      <SettingsSection id="section-avatar" title="Avatar" />
      <div className="avatar-settings-row">
        <div
          className="avatar-settings-preview"
          style={avatarDataUrl ? undefined : { background: selfColor }}
        >
          {avatarDataUrl ? (
            <img src={avatarDataUrl} alt="Your avatar" className="avatar-settings-preview__img" />
          ) : (
            <span className="avatar-settings-preview__initial" style={{ color: contrastInk(selfColor) }}>
              {name.trim().charAt(0).toUpperCase() || '?'}
            </span>
          )}
        </div>
        <div className="avatar-settings-actions">
          <button
            className="seg-btn"
            onClick={() => setCropOpen(true)}
          >
            {avatarDataUrl ? 'Change Avatar' : 'Set Avatar'}
          </button>
          {avatarDataUrl && (
            <button
              className="seg-btn avatar-settings-remove"
              onClick={() => onChangeAvatar(null)}
            >
              Remove
            </button>
          )}
        </div>
      </div>

      <hr className="settings-divider" />

      <SettingsSection id="section-accent" title="User Accent Color" />
      <span className="hint">Avatar ring and speaking glow color. Randomly generated until you pick one.</span>
      <ColorPicker value={accentColor} onPick={onChangeAccent} fallback={selfColor} label="accent color" random />

      <hr className="settings-divider" />

      <SettingsSection id="section-custom-status" title="Custom Status" />
      <CustomStatusEditor
        status={customStatus}
        expiresAt={customStatusExpiresAt}
        recents={recentStatuses}
        onRemoveRecent={onRemoveRecentStatus}
        onApply={onApplyCustomStatus}
      />

      <ToggleRow
        label="Remember recent statuses"
        value={rememberRecentStatuses}
        onChange={onChangeRememberRecentStatuses}
      />

      <SelectRow
        label="Go idle automatically"
        hint="Shows you as Idle after this long without keyboard or mouse input, and back to Online when you return. Never touches Do Not Disturb, or an Idle you chose yourself."
        value={String(autoIdleMinutes)}
        onChange={(v) => onChangeAutoIdleMinutes(Number(v))}
        options={[
          { value: '0', label: 'Never' },
          { value: '5', label: 'After 5 minutes' },
          { value: '10', label: 'After 10 minutes' },
          { value: '15', label: 'After 15 minutes' },
          { value: '30', label: 'After 30 minutes' },
          { value: '60', label: 'After an hour' },
        ]}
      />

      {cropOpen && (
        <AvatarCropModal
          onSave={(dataUrl) => {
            onChangeAvatar(dataUrl);
            setCropOpen(false);
          }}
          onCancel={() => setCropOpen(false)}
        />
      )}
    </>
  );
}
