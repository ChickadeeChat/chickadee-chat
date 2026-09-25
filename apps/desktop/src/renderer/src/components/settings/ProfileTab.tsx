import { useState } from 'react';
import { AvatarCropModal } from '../AvatarCropModal';
import { contrastInk, SELF_COLOR } from '../../lib/userColors';
import { ColorPicker } from '../ColorPicker';
import { useSetting } from '../../hooks/useSetting';
import { SelectRow } from './SelectRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';
import { CustomStatusEditor } from '../CustomStatusEditor';
import type { SettingsModalProps } from './types';
import { ROWS } from './settingsRows';

type ProfileTabProps = Pick<
  SettingsModalProps,
  | 'selfColor'
  | 'customStatus'
  | 'customStatusExpiresAt'
  | 'recentStatuses'
  | 'onRemoveRecentStatus'
  | 'onApplyCustomStatus'
> & {
  name: string;
  setName: (name: string) => void;
  commitName: () => void;
};

export function ProfileTab({
  name,
  setName,
  commitName,
  selfColor,
  customStatus,
  customStatusExpiresAt,
  recentStatuses,
  onRemoveRecentStatus,
  onApplyCustomStatus,
}: ProfileTabProps): React.JSX.Element {
  const [cropOpen, setCropOpen] = useState(false);
  const [avatarDataUrl, onChangeAvatar] = useSetting('avatarDataUrl');
  const [accentColor, onChangeAccent] = useSetting('accentColor');
  const [rememberRecentStatuses, onChangeRememberRecentStatuses] = useSetting('rememberRecentStatuses');
  const [autoIdleMinutes, onChangeAutoIdleMinutes] = useSetting('autoIdleMinutes');

  return (
    <>
      <SettingsSection id="section-identity" />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
        <label className="settings-row__label">{ROWS.displayName.label}</label>
        <input
          className="input"
          aria-label="Display name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && commitName()}
          maxLength={32}
          style={{ width: '320px' }}
        />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
        <span className="settings-row__label">{ROWS.avatarDataUrl.label}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3)' }}>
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
      </div>

      <div>
        <div className="settings-row__label">
          <span>{ROWS.accentColor.label}</span>
          <span className="hint">{ROWS.accentColor.hint}</span>
        </div>
        <ColorPicker value={accentColor} onPick={onChangeAccent} fallback={SELF_COLOR} label="accent color" random />
      </div>

      <hr className="settings-divider" />
      <SettingsSection id="section-status" />

      <CustomStatusEditor
        status={customStatus}
        expiresAt={customStatusExpiresAt}
        recents={recentStatuses}
        onRemoveRecent={onRemoveRecentStatus}
        onApply={onApplyCustomStatus}
      />

      <ToggleRow
        row={ROWS.rememberRecentStatuses}
        value={rememberRecentStatuses}
        onChange={onChangeRememberRecentStatuses}
      />

      <SelectRow
        row={ROWS.autoIdleMinutes}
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
