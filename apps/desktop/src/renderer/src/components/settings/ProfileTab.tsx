import { useState } from 'react';
import { Pencil, X } from 'lucide-react';
import { AvatarCropModal } from '../AvatarCropModal';
import { contrastInk, SELF_COLOR } from '../../lib/userColors';
import { initialOf } from '../../lib/initialOf';
import { ColorPicker } from '../ColorPicker';
import { useSetting } from '../../hooks/useSetting';
import { SelectRow } from './SelectRow';
import { SettingsCard } from './SettingsCard';
import { ToggleRow } from './ToggleRow';
import { CustomStatusEditor } from '../CustomStatusEditor';
import { useSelfColor } from '../../hooks/useProfileSync';
import { ROWS } from './settingsRows';
import { RoleStar } from '../RoleStar';

interface ProfileTabProps {
  name: string;
  setName: (name: string) => void;
  commitName: () => void;
  isOwner?: boolean;
}

export function ProfileTab({
  name,
  setName,
  commitName,
  isOwner,
}: ProfileTabProps): React.JSX.Element {
  const selfColor = useSelfColor();
  const [cropOpen, setCropOpen] = useState(false);
  const [avatarDataUrl, onChangeAvatar] = useSetting('avatarDataUrl');
  const [accentColor, onChangeAccent] = useSetting('accentColor');
  const [rememberRecentStatuses, onChangeRememberRecentStatuses] = useSetting('rememberRecentStatuses');
  const [autoIdleMinutes, onChangeAutoIdleMinutes] = useSetting('autoIdleMinutes');

  return (
    <>
      <SettingsCard id="section-profile" wide className="profile-card">
        <CustomStatusEditor>
          {({ field, recents, expiry }) => (
            <div className="profile-card__grid">
              <div className="profile-card__avatar">
                <span
                  className="avatar-settings-preview"
                  style={{ '--who': selfColor, ...(avatarDataUrl ? {} : { background: selfColor }) } as React.CSSProperties}
                >
                  {avatarDataUrl ? (
                    <img src={avatarDataUrl} alt="Your avatar" className="avatar-settings-preview__img" />
                  ) : (
                    <span className="avatar-settings-preview__initial" style={{ color: contrastInk(selfColor) }}>
                      {initialOf(name)}
                    </span>
                  )}
                </span>
                <div className="profile-card__avatar-overlay" role="group" aria-label={ROWS.avatarDataUrl.label}>
                  <button
                    type="button"
                    className="icon-btn profile-card__avatar-action"
                    onClick={() => setCropOpen(true)}
                    aria-label={avatarDataUrl ? 'Change avatar' : 'Set avatar'}
                    title={avatarDataUrl ? 'Change avatar' : 'Set avatar'}
                  >
                    <Pencil size={18} />
                  </button>
                  {avatarDataUrl && (
                    <button
                      type="button"
                      className="icon-btn icon-btn--danger profile-card__avatar-action"
                      onClick={() => onChangeAvatar(null)}
                      aria-label="Remove avatar"
                      title="Remove avatar"
                    >
                      <X size={18} />
                    </button>
                  )}
                </div>
              </div>
              <div className="profile-card__head">
                <div className="profile-card__name-row">
                  <input
                    className="input profile-card__name"
                    style={{ '--who': selfColor } as React.CSSProperties}
                    aria-label={ROWS.displayName.label}
                    placeholder="Your name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onBlur={commitName}
                    onKeyDown={(e) => e.key === 'Enter' && commitName()}
                    maxLength={32}
                  />
                  {isOwner && <RoleStar role="owner" />}
                </div>
                {field}
              </div>
              <div className="profile-card__rest">
                {recents}
                {expiry}
                <div className="profile-card__accent" role="group" aria-label={ROWS.accentColor.label}>
                  <span className="profile-card__label" title={ROWS.accentColor.hint}>
                    Accent
                  </span>
                  <ColorPicker value={accentColor} onPick={onChangeAccent} fallback={SELF_COLOR} label="accent color" random />
                </div>
              </div>
            </div>
          )}
        </CustomStatusEditor>

        {cropOpen && (
          <AvatarCropModal
            onSave={(dataUrl) => {
              onChangeAvatar(dataUrl);
              setCropOpen(false);
            }}
            onCancel={() => setCropOpen(false)}
          />
        )}
      </SettingsCard>

      <SettingsCard id="section-presence" wide>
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

        <ToggleRow
          row={ROWS.rememberRecentStatuses}
          value={rememberRecentStatuses}
          onChange={onChangeRememberRecentStatuses}
        />
      </SettingsCard>
    </>
  );
}
