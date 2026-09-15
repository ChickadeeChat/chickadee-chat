import { useState } from 'react';
import {
  MAX_BANNER_DATA_URL_LEN,
  MAX_DISPLAY_NAME_LEN,
  sanitizeBannerDataUrl,
  sanitizeUiAccentColor,
  type SpaceInfo,
} from '@chickadee/shared';
import { AvatarCropModal } from '../AvatarCropModal';
import { ColorPicker } from '../ColorPicker';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsSection } from '../settings/SettingsSection';
import { SELF_COLOR, resolveAccentColor } from '../../lib/userColors';
import { BANNER_OUTPUT_HEIGHT, BANNER_OUTPUT_WIDTH } from '../../lib/spaceHeader';

interface SpaceGeneralTabProps {
  space: SpaceInfo;
  isOwner: boolean;
  isLive: boolean;
  name: string;
  setName: (name: string) => void;
  /** Commits the name draft (blur / Enter), like Settings → Profile's display name. */
  commitName: () => void;
  onSaveBanner: (spaceId: string, bannerDataUrl: string | null) => void;
  onSaveUiAccent: (spaceId: string, uiAccentColor: string | null) => void;
  onClaimOwnership: (spaceId: string) => void;
}

/** Space Settings → General: what the Space is called and how it looks. */
export function SpaceGeneralTab({
  space,
  isOwner,
  isLive,
  name,
  setName,
  commitName,
  onSaveBanner,
  onSaveUiAccent,
  onClaimOwnership,
}: SpaceGeneralTabProps): React.JSX.Element {
  const [bannerCropOpen, setBannerCropOpen] = useState(false);

  // Both live-send AND write the Space record, so `space` is the ground truth
  // one render later — a local mirror would only be a second thing to keep
  // in step with it.
  const bannerDataUrl = sanitizeBannerDataUrl(space.bannerDataUrl);
  const uiAccentColor = sanitizeUiAccentColor(space.uiAccentColor);

  return (
    <>
      <SettingsSection id="space-section-identity" title="Identity" />

      {!isOwner && (
        <SettingsRow
          label="Managed by the Space Owner"
          hint={
            space.ownerId
              ? 'Only the Space Owner can change the name, banner and accent color.'
              : isLive
                ? 'This Space has no owner yet. Claiming it lets you rename it, set its banner and moderate it.'
                : 'This Space has no owner yet. Connect to it to claim ownership.'
          }
        >
          {!space.ownerId && isLive && (
            <button className="seg-btn" onClick={() => onClaimOwnership(space.id)}>
              Claim ownership
            </button>
          )}
        </SettingsRow>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
        <label className="settings-row__label">
          <span>Space Name</span>
          <span className="hint">Renaming propagates to every member. The invite code never changes.</span>
        </label>
        <input
          className="input"
          aria-label="Space name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && commitName()}
          placeholder="Enter new space name"
          maxLength={MAX_DISPLAY_NAME_LEN}
          disabled={!isOwner}
          style={{ width: '220px' }}
        />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
        <span className="settings-row__label">
          <span>Space Banner</span>
          <span className="hint">
            Shown at the top of the sidebar for everyone in this Space. Crops to{' '}
            <strong>{BANNER_OUTPUT_WIDTH}×{BANNER_OUTPUT_HEIGHT}px</strong>. Pick a source at least that large.
          </span>
        </span>
        <div
          className="space-banner-preview"
          style={bannerDataUrl ? undefined : { background: resolveAccentColor(space.uiAccentColor, space.id) }}
        >
          {bannerDataUrl && (
            <img src={bannerDataUrl} alt="" className="space-banner-preview__img" />
          )}
        </div>
        {isOwner && (
          <div className="avatar-settings-actions avatar-settings-actions--row">
            <button className="seg-btn" onClick={() => setBannerCropOpen(true)}>
              {bannerDataUrl ? 'Change Banner' : 'Set Banner'}
            </button>
            {bannerDataUrl && (
              <button
                className="seg-btn avatar-settings-remove"
                onClick={() => onSaveBanner(space.id, null)}
              >
                Remove
              </button>
            )}
          </div>
        )}
      </div>

      {isOwner && (
        <>
          <hr className="settings-divider" />
          <SettingsSection id="space-section-appearance" title="Appearance" />

          <div>
            <div className="settings-row__label">
              <span>Space UI Accent Color</span>
              <span className="hint">
                Used by everyone in this Space who follows the Space's theme. Their own Settings
                window keeps their own color.
              </span>
            </div>
            <ColorPicker
              value={uiAccentColor || SELF_COLOR}
              onPick={(c) => onSaveUiAccent(space.id, c)}
              fallback={SELF_COLOR}
              label="Space UI accent color"
            >
              <button
                type="button"
                className="seg-btn accent-reset"
                onClick={() => onSaveUiAccent(space.id, null)}
              >
                Reset
              </button>
            </ColorPicker>
          </div>
        </>
      )}

      {bannerCropOpen && (
        <AvatarCropModal
          outputWidth={BANNER_OUTPUT_WIDTH}
          outputHeight={BANNER_OUTPUT_HEIGHT}
          title="Set Space Banner"
          saveLabel="Save Banner"
          maxDataUrlLen={MAX_BANNER_DATA_URL_LEN}
          onSave={(dataUrl) => {
            onSaveBanner(space.id, dataUrl);
            setBannerCropOpen(false);
          }}
          onCancel={() => setBannerCropOpen(false)}
        />
      )}
    </>
  );
}
