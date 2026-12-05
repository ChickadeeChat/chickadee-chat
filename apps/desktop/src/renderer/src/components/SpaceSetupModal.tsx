import { useState, useEffect, useId, useRef } from 'react';
import { CircleAlert, ImagePlus, X } from 'lucide-react';
import { MAX_BANNER_DATA_URL_LEN, signalingUrlError } from '@chickadee/shared';
import { Logo } from './Logo';
import { CommunityServerSelect } from './CommunityServerSelect';
import { useCommunityServers } from '../lib/communityServers';
import { AdvancedConnectionSettings, ServerFields } from './AdvancedConnectionSettings';
import { SegmentedGroup } from './SegmentedGroup';
import { AvatarCropModal } from './AvatarCropModal';
import { HowItWorksCards } from './HowItWorks';
import { DOCK_MODAL, useOverlay } from '../lib/overlays';
import { BANNER_OUTPUT_HEIGHT, BANNER_OUTPUT_WIDTH } from '../lib/spaceHeader';
import type { HostReach } from '../../../ipc/channels';
import { writeSetting } from '../lib/settings';
import { WHERE_LABEL, addSpace, type AddSpaceResult, type Where } from '../lib/spaces';
import { inviteCodeIn, parseInviteCode } from '../lib/spaceKey';

const JOIN_ERRORS: Record<Extract<AddSpaceResult, { ok: false }>['reason'], string> = {
  // The server keeps Spaces in memory: after a restart a good code is unknown until a member reconnects.
  'not-found': 'Nobody from this Space has been online lately, or the code has a typo. Ask a member to open Chickadee, then try again.',
  'wrong-secret': 'This signaling server needs a join secret, and that one does not match.',
  refused: 'That Space does not exist, no one is in it, or the join secret is wrong.',
  unreachable: "Couldn't reach the signaling server. Check your connection.",
  newer: 'This code needs a newer Chickadee. Update, then try again.',
  'no-server': 'This code is from an older version · ask for a fresh one.',
  'host-failed': "Couldn't start hosting on this PC.",
};

const LAN_ONLY = 'so only people on your network could join a Space hosted here.';
const HERE_HINTS: Record<HostReach, string> = {
  checking: 'Checking your router…',
  internet: 'Friends can join while Chickadee is running here.',
  unmapped: `Your router won't open a port for this PC, ${LAN_ONLY}`,
  lan: `Another router sits in front of yours, ${LAN_ONLY}`,
  off: `Port opening is off in Settings, ${LAN_ONLY}`,
};

interface SpaceSetupModalProps {
  /** First run: collect a display name before the Space step. */
  needsName?: boolean;
  /** Which half of the segmented control opens. */
  initialAction?: 'create' | 'join';
  /** An invite link's code, filled into Join; a later one replaces it while the dialog is open. */
  initialCode?: string;
  /** Called once a Space is added; onboarding cannot be dismissed, since there is nothing behind it to return to. */
  onClose?: () => void;
}

/**
 * The one create-a-Space / join-a-Space dialog: the first-run welcome and every
 * later "add a Space" are the same two-half form, so a change to either reaches
 * both. `needsName` is the only difference: onboarding prepends the display-name
 * and how-it-works steps and cannot be dismissed.
 */
export function SpaceSetupModal({
  needsName = false,
  initialAction = 'join',
  initialCode,
  onClose,
}: SpaceSetupModalProps): React.JSX.Element {
  const dismiss = needsName ? undefined : onClose;
  const [step, setStep] = useState<1 | 2 | 3>(needsName ? 1 : 3);
  const [displayName, setDisplayName] = useState('');
  const [action, setAction] = useState<'create' | 'join'>(initialAction);
  const [spaceValue, setSpaceValue] = useState('');
  // Create-only, and kept across a switch to Join and back: it is work the
  // user already did, and only the create branch ever reads it.
  const [bannerDataUrl, setBannerDataUrl] = useState<string | null>(null);
  const [bannerCropOpen, setBannerCropOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [customSignalingUrl, setCustomSignalingUrl] = useState('');
  const [joinSecret, setJoinSecret] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [where, setWhere] = useState<Exclude<Where, 'none'>>('here');
  const [routerReach, setRouterReach] = useState<HostReach | null>(() => (window.chickadee?.localSignaling ? null : 'internet'));
  const touched = useRef(false);
  // Read per render, not at load: the config never changes at run time, and a test swaps it.
  const hasCommunity = !!window.chickadee?.communityListHost;
  const [communityUrl, setCommunityUrl] = useState('');
  const servers = useCommunityServers(action === 'create' && where === 'community');
  const entry = servers?.find((s) => s.url === communityUrl);
  // The fields are shared and kept across a Create/Join switch, so Create sends them only from Custom.
  const sendsServer = action === 'join' || where === 'custom';
  const server = sendsServer ? customSignalingUrl.trim() : '';
  const missingServer = action === 'create' && ((where === 'custom' && !server) || (where === 'community' && !entry));

  const inputRef = useRef<HTMLInputElement>(null);

  // Yields while the crop modal is up: the window-focus refocus would pull
  // focus out from under it when its file picker closes. Closing the crop returns focus here.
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

  // Asked at mount, which is the first onboarding step, so the answer is ready by the Space step.
  useEffect(() => {
    let live = true;
    void window.chickadee?.localSignaling?.probe?.().then((reach) => {
      if (!live) return;
      setRouterReach(reach);
      if (reach !== 'internet' && window.chickadee?.communityListHost && !touched.current) setWhere('community');
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!initialCode) return;
    setAction('join');
    setSpaceValue(initialCode);
  }, [initialCode]);

  // A full code copied before Join opened fills an empty field. Read only here, never in the background.
  useEffect(() => {
    if (action !== 'join') return;
    let live = true;
    void window.chickadee?.readClipboard?.().then((text) => {
      // Far past any code: a large clipboard is never one, and is not worth splitting.
      const code = text.length <= 8192 && parseInviteCode(text).spaceKey ? inviteCodeIn(text) : '';
      if (live && code) setSpaceValue((value) => value || code);
    });
    return () => {
      live = false;
    };
  }, [action]);

  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const spaceFieldId = useId();
  useOverlay({ dockWidth: DOCK_MODAL, onClose: dismiss, root });

  function next(): void {
    if (displayName.trim()) {
      setStep(2);
    }
  }

  async function finish(): Promise<void> {
    const name = displayName.trim();
    const val = spaceValue.trim();
    if (!val || checking || (needsName && !name) || missingServer) return;
    const urlError = signalingUrlError(server);
    if (urlError) {
      setError(urlError);
      return;
    }
    setError(null);
    setChecking(true);
    const customUrl = (where === 'community' && action === 'create' ? entry?.url : server) || undefined;
    const secret = (sendsServer && joinSecret) || undefined;
    const result = await addSpace(
      action === 'create'
        ? {
            action,
            name: val,
            server: where === 'here' ? 'here' : customUrl!,
            backups: where === 'community' ? entry?.backups : undefined,
            joinSecret: secret,
            bannerDataUrl: bannerDataUrl ?? undefined,
          }
        : { action, code: val, customSignalingUrl: customUrl, joinSecret: secret },
    );
    if (result.ok) {
      // Onboarding commits the display name only once the Space is confirmed, so a
      // failed join doesn't leave the first run half-applied; it unmounts itself once the name lands.
      if (needsName) writeSetting('displayName', name);
      onClose?.();
      return;
    }
    setChecking(false);
    setError(JOIN_ERRORS[result.reason]);
  }

  return (
    <div
      className={`backdrop backdrop--scrim backdrop--modal backdrop--welcome${needsName ? ' backdrop--onboarding' : ''}`}
      onClick={dismiss}
    >
      <div
        ref={root}
        className="modal-panel dialog-surface modal-panel--welcome scroll-host"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {dismiss && (
          <button className="icon-btn welcome__close" onClick={dismiss} aria-label="Close">
            <X size={14} />
          </button>
        )}
        <div className="welcome__scroll">
          <Logo size={64} className="welcome__logo" />
          <h2 className="welcome__title" id={titleId}>
            {needsName ? (
              <>
                Welcome to Chickadee <span className="sidebar__wordmark-accent">CHAT</span>
              </>
            ) : (
              'Add a Space'
            )}
          </h2>
          {needsName && (
            <div className="welcome__steps" aria-hidden>
              {[1, 2, 3].map((s) => (
                <span key={s} className={s === step ? 'welcome__step--current' : undefined} />
              ))}
            </div>
          )}

          {step === 1 ? (
            <>
              <p className="welcome__sub">Choose a display name to get started.</p>
              <input
                ref={inputRef}
                className="welcome__input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  // Step 2's Next mounts focused within this keydown; the same Enter would click it.
                  e.preventDefault();
                  next();
                }}
                aria-label="Display name"
                placeholder="e.g. Birby"
                maxLength={32}
              />
            </>
          ) : step === 2 ? (
            <>
              <p className="welcome__sub">Hi, {displayName.trim()}. Here’s how Chickadee works.</p>
              <HowItWorksCards />
            </>
          ) : (
            <>
              <p className="welcome__sub">Join an existing Space or create your own.</p>

              <div className="seg-group welcome__seg">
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
              </div>

              <div className="field welcome__field">
                <label className="field-label" htmlFor={spaceFieldId}>
                  {action === 'create' ? 'Space Name' : 'Invite Code'}
                </label>
                <input
                  ref={inputRef}
                  id={spaceFieldId}
                  className="welcome__input"
                  value={spaceValue}
                  onChange={(e) => {
                    setSpaceValue(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void finish();
                  }}
                  placeholder={action === 'create' ? 'e.g. Midnight Lounge' : 'Paste the invite code a friend sent you'}
                  maxLength={action === 'create' ? 32 : undefined}
                  disabled={checking}
                />

                {error && <p className="field-error"><CircleAlert size={12} className="danger-mark" aria-hidden />{error}</p>}

                {action === 'create' && (
                  <>
                    <span className="field-label">Where it lives</span>
                    <SegmentedGroup
                      className="welcome__seg"
                      value={where}
                      onChange={(choice) => {
                        touched.current = true;
                        setWhere(choice);
                      }}
                      options={[
                        { value: 'here', label: WHERE_LABEL.here },
                        ...(hasCommunity ? [{ value: 'community' as const, label: WHERE_LABEL.community }] : []),
                        { value: 'custom', label: WHERE_LABEL.custom },
                      ]}
                    />
                    {where === 'custom' ? (
                      <ServerFields
                        customSignalingUrl={customSignalingUrl}
                        setCustomSignalingUrl={setCustomSignalingUrl}
                        joinSecret={joinSecret}
                        setJoinSecret={setJoinSecret}
                        onEnterKeyDown={() => void finish()}
                      />
                    ) : where === 'community' ? (
                      <CommunityServerSelect servers={servers} value={communityUrl} onChange={setCommunityUrl} />
                    ) : (
                      <p className="hint">{HERE_HINTS[routerReach ?? 'checking']}</p>
                    )}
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

                {action === 'join' && (
                  <AdvancedConnectionSettings
                    customSignalingUrl={customSignalingUrl}
                    setCustomSignalingUrl={setCustomSignalingUrl}
                    joinSecret={joinSecret}
                    setJoinSecret={setJoinSecret}
                    advancedOpen={advancedOpen}
                    setAdvancedOpen={setAdvancedOpen}
                    onEnterKeyDown={() => void finish()}
                  />
                )}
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
        <div className="welcome__actions">
          {step === 1 ? (
            <button className="btn btn--primary welcome__submit" onClick={next} disabled={!displayName.trim()}>
              Next
            </button>
          ) : step === 2 ? (
            <>
              <button className="btn btn--ghost welcome__back" onClick={() => setStep(1)}>
                Back
              </button>
              <button className="btn btn--primary welcome__submit" onClick={() => setStep(3)} autoFocus>
                Next
              </button>
            </>
          ) : (
            <>
              {needsName && (
                <button
                  className="btn btn--ghost welcome__back"
                  onClick={() => {
                    setStep(2);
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
                disabled={!spaceValue.trim() || checking || missingServer}
              >
                {checking ? 'Checking…' : action === 'create' ? 'Create Space' : 'Join Space'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
