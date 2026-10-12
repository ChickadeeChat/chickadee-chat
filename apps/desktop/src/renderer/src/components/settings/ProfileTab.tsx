import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { AvatarCropModal } from '../AvatarCropModal';
import { contrastInk, SELF_COLOR } from '../../lib/userColors';
import { initialOf } from '../../lib/initialOf';
import { ColorPicker } from '../ColorPicker';
import { useSetting } from '../../hooks/useSetting';
import { SelectRow } from './SelectRow';
import { SettingsCard, SettingsCardStack } from './SettingsCard';
import { ToggleRow } from './ToggleRow';
import { CustomStatusEditor } from '../CustomStatusEditor';
import { useSelfColor } from '../../hooks/useProfileSync';
import { useOwnCustomStatus } from '../../hooks/useCustomStatus';
import { formatStatusLine } from '../../lib/customStatus';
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
  const { customStatus } = useOwnCustomStatus();
  const statusLine = formatStatusLine(customStatus?.emoji ?? '', customStatus?.text ?? '');
  const [cropOpen, setCropOpen] = useState(false);
  const [avatarDataUrl, onChangeAvatar] = useSetting('avatarDataUrl');
  const [accentColor, onChangeAccent] = useSetting('accentColor');
  const [rememberRecentStatuses, onChangeRememberRecentStatuses] = useSetting('rememberRecentStatuses');
  const [autoIdleMinutes, onChangeAutoIdleMinutes] = useSetting('autoIdleMinutes');

  return (
    <>
      <SettingsCard id="section-identity" wide className="identity-hero">
        <div className="identity-hero__preview">
          <div className="identity-hero__avatar">
            <button
              type="button"
              className="identity-hero__avatar-btn"
              onClick={() => setCropOpen(true)}
              aria-label={avatarDataUrl ? 'Change avatar' : 'Set avatar'}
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
              <span className="identity-hero__avatar-badge" aria-hidden="true">
                <Pencil size={12} />
              </span>
            </button>
            {avatarDataUrl && (
              <button type="button" className="btn btn--ghost identity-hero__remove" onClick={() => onChangeAvatar(null)}>
                Remove
              </button>
            )}
          </div>
          <div className="identity-hero__who">
            <span
              className={`identity-hero__name${name ? '' : ' identity-hero__name--empty'}`}
              style={{ '--who': selfColor } as React.CSSProperties}
            >
              {name || 'Your name'}
            </span>
            {statusLine && <span className="identity-hero__status">{statusLine}</span>}
          </div>
        </div>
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

      <SettingsCardStack>
        <SettingsCard id="section-display-name">
          <input
            className="input"
            aria-label={ROWS.displayName.label}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => e.key === 'Enter' && commitName()}
            maxLength={32}
          />
          <div className="settings-card__hint-row">
            <span className="hint">Shown to everyone in your Spaces.</span>
            <span className="hint">{name.length}/32</span>
          </div>
        </SettingsCard>

        <SettingsCard id="section-accent">
          <span className="hint">{ROWS.accentColor.hint}</span>
          <ColorPicker value={accentColor} onPick={onChangeAccent} fallback={SELF_COLOR} label="accent color" random />
        </SettingsCard>
      </SettingsCardStack>

      <SettingsCard id="section-status">
        <CustomStatusEditor />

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
      </SettingsCard>
    </>
  );
}
