import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { AvatarCropModal } from '../AvatarCropModal';
import { ChevronMenu } from '../ChevronMenu';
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

interface ProfileTabProps {
  name: string;
  setName: (name: string) => void;
  commitName: () => void;
}

export function ProfileTab({
  name,
  setName,
  commitName,
}: ProfileTabProps): React.JSX.Element {
  const selfColor = useSelfColor();
  const [cropOpen, setCropOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);
  const [nameFocused, setNameFocused] = useState(false);
  const [avatarDataUrl, onChangeAvatar] = useSetting('avatarDataUrl');
  const [accentColor, onChangeAccent] = useSetting('accentColor');
  const [rememberRecentStatuses, onChangeRememberRecentStatuses] = useSetting('rememberRecentStatuses');
  const [autoIdleMinutes, onChangeAutoIdleMinutes] = useSetting('autoIdleMinutes');

  return (
    <>
      <SettingsCard id="section-profile" wide className="profile-card">
        <div className="profile-card__grid">
          <button
            type="button"
            className="profile-card__avatar-btn"
            onClick={(e) => (avatarDataUrl ? setMenuAnchor(e.currentTarget.getBoundingClientRect()) : setCropOpen(true))}
            aria-label={avatarDataUrl ? 'Change avatar' : 'Set avatar'}
            aria-haspopup={avatarDataUrl ? 'menu' : undefined}
            title={`${ROWS.avatarDataUrl.label}: click to change`}
          >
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
            <span className="profile-card__avatar-badge" aria-hidden="true">
              <Pencil size={12} />
            </span>
          </button>

          <div className="profile-card__fields">
            <input
              className="input profile-card__name"
              style={{ '--who': selfColor } as React.CSSProperties}
              aria-label={ROWS.displayName.label}
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onFocus={() => setNameFocused(true)}
              onBlur={() => {
                setNameFocused(false);
                commitName();
              }}
              onKeyDown={(e) => e.key === 'Enter' && commitName()}
              maxLength={32}
            />
            {nameFocused && (
              <div className="settings-card__hint-row">
                <span className="hint">Shown to everyone in your Spaces.</span>
                <span className="hint">{name.length}/32</span>
              </div>
            )}
            <CustomStatusEditor />
            <div className="profile-card__accent" role="group" aria-label={ROWS.accentColor.label}>
              <span className="profile-card__label" title={ROWS.accentColor.hint}>
                Accent
              </span>
              <ColorPicker value={accentColor} onPick={onChangeAccent} fallback={SELF_COLOR} label="accent color" random />
            </div>
          </div>
        </div>

        {menuAnchor && (
          <ChevronMenu anchorRect={menuAnchor} onClose={() => setMenuAnchor(null)} placement="below" className="plus-menu menu-surface">
            <button
              type="button"
              className="menu-item"
              onClick={() => {
                setMenuAnchor(null);
                setCropOpen(true);
              }}
            >
              Change photo
            </button>
            <button
              type="button"
              className="menu-item"
              onClick={() => {
                setMenuAnchor(null);
                onChangeAvatar(null);
              }}
            >
              Remove photo
            </button>
          </ChevronMenu>
        )}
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
