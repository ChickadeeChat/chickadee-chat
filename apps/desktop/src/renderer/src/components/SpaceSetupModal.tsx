import { useState, useEffect, useRef } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { MAX_BANNER_DATA_URL_LEN } from '@chickadee/shared';
import { Logo } from './Logo';
import { AdvancedConnectionSettings } from './AdvancedConnectionSettings';
import { AvatarCropModal } from './AvatarCropModal';
import { BANNER_OUTPUT_HEIGHT, BANNER_OUTPUT_WIDTH } from '../lib/spaceHeader';
import type { AddSpaceResult } from '../hooks/useSpaces';

interface SpaceSetupModalProps {
  /** First run: collect a display name before the Space step. */
  needsName?: boolean;
  /** Which half of the segmented control opens. */
  initialAction?: 'create' | 'join';
  onSubmit: (
    spaceNameOrCode: string,
    action: 'create' | 'join',
    customSignalingUrl?: string,
    joinSecret?: string,
    displayName?: string,
    bannerDataUrl?: string,
  ) => Promise<AddSpaceResult>;
  /** Absent during onboarding — there is nothing behind the dialog to return to. */
  onClose?: () => void;
}

/**
 * The one create-a-Space / join-a-Space dialog: the first-run welcome and every
 * later "add a Space" are the same two-half form, so a change to either reaches
 * both. `needsName` is the only difference — onboarding prepends the display-name
 * step and cannot be dismissed.
 */
export function SpaceSetupModal({
  needsName = false,
  initialAction = 'create',
  onSubmit,
  onClose,
}: SpaceSetupModalProps): React.JSX.Element {
  const [step, setStep] = useState<1 | 2>(needsName ? 1 : 2);
  const [displayName, setDisplayName] = useState('');
  const [action, setAction] = useState<'create' | 'join'>(initialAction);
  const [spaceValue, setSpaceValue] = useState('');
  // Create-only, and kept across a switch to Join and back — it is work the
  // user already did, and only the create branch ever reads it.
  const [bannerDataUrl, setBannerDataUrl] = useState<string | null>(null);
  const [bannerCropOpen, setBannerCropOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [customSignalingUrl, setCustomSignalingUrl] = useState('');
  const [joinSecret, setJoinSecret] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);

  // Both yield while the crop modal is up: the window-focus refocus would pull
  // focus out from under it when its file picker closes, and Escape belongs to
  // the topmost dialog. Closing the crop returns focus here.
  useEffect(() => {
    if (bannerCropOpen) return;
    function tryFocus(): void {
      inputRef.current?.focus();
    }
    window.addEventListener('focus', tryFocus);
    const timer = setTimeout(tryFocus, 100);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', tryFocus);
    };
  }, [step, action, bannerCropOpen]);

  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !bannerCropOpen) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, bannerCropOpen]);

  function next(): void {
    if (displayName.trim()) {
      setStep(2);
    }
  }

  async function finish(): Promise<void> {
    const name = displayName.trim();
    const val = spaceValue.trim();
    if (!val || checking || (needsName && !name)) return;
    setError(null);
    setChecking(true);
    const result = await onSubmit(
      val,
      action,
      customSignalingUrl.trim() || undefined,
      joinSecret || undefined,
      needsName ? name : undefined,
      action === 'create' ? bannerDataUrl ?? undefined : undefined,
    );
    // Onboarding unmounts itself once the name lands; only surface failures.
    if (result.ok) {
      onClose?.();
      return;
    }
    setChecking(false);
    setError(
      result.reason === 'unreachable'
        ? "Couldn't reach the signaling server. Check your connection."
        : 'That Space does not exist (or no one is currently in it).',
    );
  }

  return (
    <div className="backdrop backdrop--scrim backdrop--modal" onClick={onClose}>
      <div className="modal-panel modal-panel--welcome edge-fade" onClick={(e) => e.stopPropagation()}>
        {onClose && (
          <button className="icon-btn welcome__close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        )}
        <div className="welcome__scroll edge-fade__scroll">
          <Logo size={64} className="welcome__logo" />
          <h2 className="welcome__title">
            {needsName ? (
              <>
                Welcome to Chickadee <span className="sidebar__wordmark-accent">CHAT</span>
              </>
            ) : (
              'Add a Space'
            )}
          </h2>

          {step === 1 ? (
            <>
              <p className="welcome__sub">Choose a display name to get started.</p>
              <input
                ref={inputRef}
                className="welcome__input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && next()}
                placeholder="e.g. Birby"
                maxLength={32}
              />
              <button
                className="btn btn--primary btn--block"
                onClick={next}
                disabled={!displayName.trim()}
              >
                Next
              </button>
            </>
          ) : (
            <>
              <p className="welcome__sub">Create your own private space or join an existing one.</p>

              <div className="seg-group welcome__seg">
                <button
                  className={`seg-btn ${action === 'create' ? 'seg-btn--active' : ''}`}
                  onClick={() => {
                    setAction('create');
                    setSpaceValue('');
                    setError(null);
                  }}
                >
                  Create Space
                </button>
                <button
                  className={`seg-btn ${action === 'join' ? 'seg-btn--active' : ''}`}
                  onClick={() => {
                    setAction('join');
                    setSpaceValue('');
                    setError(null);
                  }}
                >
                  Join Space
                </button>
              </div>

              <div className="field welcome__field">
                <label className="field-label">
                  {action === 'create' ? 'Space Name' : 'Invite Code / Space ID'}
                </label>
                <input
                  ref={inputRef}
                  className="welcome__input"
                  value={spaceValue}
                  onChange={(e) => {
                    setSpaceValue(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void finish();
                  }}
                  placeholder={action === 'create' ? 'e.g. Midnight Lounge' : 'e.g. midnight-lounge-7f8a3'}
                  maxLength={action === 'create' ? 32 : undefined}
                  disabled={checking}
                />

                {error && <p className="field-error">{error}</p>}

                {action === 'create' && (
                  <>
                    <span className="field-label">Space Banner</span>
                    <div className="welcome__banner">
                      <button
                        type="button"
                        className="space-banner-preview"
                        onClick={() => setBannerCropOpen(true)}
                        disabled={checking}
                      >
                        {bannerDataUrl ? (
                          <img src={bannerDataUrl} alt="" className="space-banner-preview__img" />
                        ) : (
                          <>
                            <ImagePlus size={18} />
                            <span>Add a banner (optional)</span>
                          </>
                        )}
                      </button>
                      {bannerDataUrl && (
                        <button
                          type="button"
                          className="icon-btn welcome__banner-clear"
                          onClick={() => setBannerDataUrl(null)}
                          aria-label="Remove banner"
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  </>
                )}

                <AdvancedConnectionSettings
                  customSignalingUrl={customSignalingUrl}
                  setCustomSignalingUrl={setCustomSignalingUrl}
                  joinSecret={joinSecret}
                  setJoinSecret={setJoinSecret}
                  advancedOpen={advancedOpen}
                  setAdvancedOpen={setAdvancedOpen}
                  onEnterKeyDown={() => void finish()}
                />
              </div>

              <div className="welcome__actions">
                {needsName && (
                  <button
                    className="btn btn--ghost welcome__back"
                    onClick={() => {
                      setStep(1);
                      setError(null);
                    }}
                    disabled={checking}
                  >
                    Back
                  </button>
                )}
                <button
                  className="btn btn--primary welcome__submit"
                  onClick={() => void finish()}
                  disabled={!spaceValue.trim() || checking}
                >
                  {checking ? 'Checking…' : action === 'create' ? 'Create Space' : 'Join Space'}
                </button>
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
                setBannerDataUrl(dataUrl);
                setBannerCropOpen(false);
              }}
              onCancel={() => setBannerCropOpen(false)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
