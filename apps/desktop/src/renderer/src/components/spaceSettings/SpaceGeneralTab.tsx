import { useState } from 'react';
import { ImagePlus } from 'lucide-react';
import {
  MAX_BANNER_DATA_URL_LEN,
  MAX_DISPLAY_NAME_LEN,
  isIdentityKey,
  type SpaceInfo,
} from '@chickadee/shared';
import { AvatarCropModal } from '../AvatarCropModal';
import { ColorPicker } from '../ColorPicker';
import { useDraft } from '../../hooks/useDraft';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsCard } from '../settings/SettingsCard';
import { SpaceNoteEditor } from '../chat/SpaceNote';
import { DEFAULT_UI_ACCENT, UI_ACCENT_COLORS } from '../../lib/userColors';
import { claimOwnership, editSpace } from '../../lib/spaces';
import type { SpaceEdit } from '../../lib/spaceSync';
import { BANNER_OUTPUT_HEIGHT, BANNER_OUTPUT_WIDTH } from '../../lib/spaceHeader';

interface SpaceGeneralTabProps {
  space: SpaceInfo;
  isOwner: boolean;
  isLive: boolean;
}

/** Space Settings → General: what the Space is called and how it looks. */
export function SpaceGeneralTab({ space, isOwner, isLive }: SpaceGeneralTabProps): React.JSX.Element {
  const onEdit = (edit: SpaceEdit): void => editSpace(space.id, edit);
  const name = useDraft(space.name, (next) => onEdit({ name: next }));
  const [bannerCropOpen, setBannerCropOpen] = useState(false);

  // Both write the Space record, so `space` is the ground truth one render
  // later: a local mirror would only be a second thing to keep in step with it.
  const { bannerDataUrl, uiAccentColor } = space;

  // A saved owner from before identity keys can never connect again, so the Space reads as unowned and claimable.
  const hasOwner = isIdentityKey(space.ownerId);
  return (
    <>
      <SettingsCard title="Identity" wide>
        {isOwner && (
          <SettingsRow
            label="You own this Space"
            hint="Ownership lives on this PC. Before you reinstall or switch PCs, use Move to another PC in Settings → System."
          />
        )}
        {!isOwner && (
          <SettingsRow
            label="Managed by the Space Owner"
            hint={
              hasOwner
                ? 'Only the Space Owner can change the name, banner, accent color and pinned note.'
                : isLive
                  ? 'This Space has no owner yet. Claiming it lets you rename it, set its banner and moderate it.'
                  : 'This Space has no owner yet. Connect to it to claim ownership.'
            }
          >
            {!hasOwner && isLive && (
              <button className="seg-btn" onClick={() => claimOwnership(space.id)}>
                Claim ownership
              </button>
            )}
          </SettingsRow>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
          <label className="settings-row__label">
            <span>Space Name</span>
            <span className="hint">Renaming propagates to every member and keeps the invite code.</span>
          </label>
          <input
            className="input"
            aria-label="Space name"
            {...name.inputProps}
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
          {bannerDataUrl ? (
            <div className="space-banner-preview">
              <img src={bannerDataUrl} alt="" className="space-banner-preview__img" />
            </div>
          ) : isOwner && (
            <button type="button" className="space-banner-preview" onClick={() => setBannerCropOpen(true)}>
              <ImagePlus size={18} />
              <span>Add a banner</span>
            </button>
          )}
          {isOwner && bannerDataUrl && (
            <div className="avatar-settings-actions avatar-settings-actions--row">
              <button className="seg-btn" onClick={() => setBannerCropOpen(true)}>
                Change Banner
              </button>
              <button
                className="seg-btn avatar-settings-remove"
                onClick={() => onEdit({ bannerDataUrl: null })}
              >
                Remove
              </button>
            </div>
          )}
        </div>

        {bannerCropOpen && (
          <AvatarCropModal
            outputWidth={BANNER_OUTPUT_WIDTH}
            outputHeight={BANNER_OUTPUT_HEIGHT}
            title="Set Space Banner"
            saveLabel="Save Banner"
            maxDataUrlLen={MAX_BANNER_DATA_URL_LEN}
            onSave={(dataUrl) => {
              onEdit({ bannerDataUrl: dataUrl });
              setBannerCropOpen(false);
            }}
            onCancel={() => setBannerCropOpen(false)}
          />
        )}
      </SettingsCard>

      {isOwner && (
        <SettingsCard title="Appearance" wide>
          <div>
            <div className="settings-row__label">
              <span>Space UI Accent Color</span>
              <span className="hint">
                Used by everyone in this Space who follows the Space's theme. Their own Settings
                window keeps their own color.
              </span>
            </div>
            <ColorPicker
              value={uiAccentColor || DEFAULT_UI_ACCENT}
              onPick={(c) => onEdit({ uiAccentColor: c })}
              onReset={() => onEdit({ uiAccentColor: null })}
              presets={UI_ACCENT_COLORS}
              label="Space UI accent color"
            />
          </div>
        </SettingsCard>
      )}

      {isOwner && (
        <SettingsCard title="Pinned note" wide>
          <span className="settings-row__label">
            <span className="hint">Shown above Space chat for everyone in this Space. Links open in your browser.</span>
          </span>
          {/* Keyed on the note, so one arriving from the server replaces the draft. */}
          <SpaceNoteEditor key={space.note ?? ''} note={space.note ?? ''} onSave={(note) => onEdit({ note })} />
        </SettingsCard>
      )}
    </>
  );
}
