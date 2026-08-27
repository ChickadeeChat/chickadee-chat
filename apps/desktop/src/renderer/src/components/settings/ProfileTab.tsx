import { useState } from 'react';
import { AvatarCropModal } from '../AvatarCropModal';
import { USER_COLORS, contrastInk, randomAccentColor } from '../../lib/userColors';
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

  return (
    <>
      <SettingsSection id="section-display-name" title="Display Name" />
      <label className="field">
        <span>Display name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && commitName()}
          maxLength={32}
          autoFocus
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
      <div className="accent-swatches">
        {USER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className={`accent-swatch${accentColor.toLowerCase() === c.toLowerCase() ? ' accent-swatch--active' : ''}`}
            style={{ background: c }}
            onClick={() => onChangeAccent(c)}
            aria-label={`Use accent color ${c}`}
          />
        ))}
        {accentColor && !USER_COLORS.some((c) => c.toLowerCase() === accentColor.toLowerCase()) && (
          <button
            type="button"
            className="accent-swatch accent-swatch--active"
            style={{ background: accentColor }}
            onClick={() => {}}
            aria-label={`Use custom accent color ${accentColor}`}
          />
        )}
        <label
          className="accent-swatch accent-swatch--custom"
          aria-label="Pick a custom accent color"
        >
          +
          <input
            type="color"
            value={accentColor || selfColor}
            onChange={(e) => onChangeAccent(e.target.value)}
          />
        </label>
        <button type="button" className="seg-btn accent-reset" onClick={() => onChangeAccent(randomAccentColor())}>
          Random
        </button>
      </div>

      <hr className="settings-divider" />

      <SettingsSection id="section-custom-status" title="Custom Status" />
      <span className="hint">
        A short line shown under your name. The same editor lives in the status popover on your
        sidebar avatar &mdash; one setting, two places to reach it.
      </span>
      <CustomStatusEditor
        status={customStatus}
        expiresAt={customStatusExpiresAt}
        recents={recentStatuses}
        onRemoveRecent={onRemoveRecentStatus}
        onApply={onApplyCustomStatus}
      />

      <ToggleRow
        label="Remember recent statuses"
        hint="Offer statuses you've used before as one-tap chips. Turning this off also forgets the ones already remembered."
        value={rememberRecentStatuses}
        onChange={onChangeRememberRecentStatuses}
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
