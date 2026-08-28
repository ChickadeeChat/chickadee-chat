import type { useSpaceJoin } from '../hooks/useSpaceJoin';
import { AdvancedConnectionSettings } from './AdvancedConnectionSettings';
import { Modal } from './Modal';

interface SpaceJoinDialogsProps {
  /** The whole hook value — these two dialogs are its only render site. */
  spaceJoin: ReturnType<typeof useSpaceJoin>;
}

export function SpaceJoinDialogs({ spaceJoin }: SpaceJoinDialogsProps): React.JSX.Element {
  return (
    <>
      {spaceJoin.createSpaceOpen && (
        <Modal title="Create a Space" onClose={spaceJoin.closeCreateSpace}>
          <div className="field">
            <label className="field-label">Space Name</label>
            <input
              className="welcome__input"
              value={spaceJoin.newSpaceName}
              onChange={(e) => spaceJoin.setNewSpaceName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') spaceJoin.submitCreateSpace();
              }}
              placeholder="e.g. Midnight Lounge"
              autoFocus
              maxLength={32}
            />
          </div>
          <AdvancedConnectionSettings
            customSignalingUrl={spaceJoin.customSignalingUrl}
            setCustomSignalingUrl={spaceJoin.setCustomSignalingUrl}
            joinSecret={spaceJoin.joinSecret}
            setJoinSecret={spaceJoin.setJoinSecret}
            advancedOpen={spaceJoin.advancedOpen}
            setAdvancedOpen={spaceJoin.setAdvancedOpen}
            onEnterKeyDown={spaceJoin.submitCreateSpace}
          />
          <button
            className="btn btn--primary"
            onClick={spaceJoin.submitCreateSpace}
            disabled={!spaceJoin.newSpaceName.trim()}
          >
            Create Space
          </button>
        </Modal>
      )}

      {spaceJoin.joinSpaceOpen && (
        <Modal title="Join a Space" onClose={spaceJoin.closeJoinSpace}>
          <div className="field">
            <label className="field-label">Invite Code / Space ID</label>
            <input
              className="welcome__input"
              value={spaceJoin.inviteCodeInput}
              onChange={(e) => { spaceJoin.setInviteCodeInput(e.target.value); spaceJoin.setJoinError(null); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void spaceJoin.submitJoinSpace();
              }}
              placeholder="e.g. midnight-lounge-7f8a3"
              autoFocus
              disabled={spaceJoin.joinChecking}
            />
          </div>
          {spaceJoin.joinError && <p className="field-error">{spaceJoin.joinError}</p>}
          <AdvancedConnectionSettings
            customSignalingUrl={spaceJoin.customSignalingUrl}
            setCustomSignalingUrl={spaceJoin.setCustomSignalingUrl}
            joinSecret={spaceJoin.joinSecret}
            setJoinSecret={spaceJoin.setJoinSecret}
            advancedOpen={spaceJoin.advancedOpen}
            setAdvancedOpen={spaceJoin.setAdvancedOpen}
            onEnterKeyDown={() => void spaceJoin.submitJoinSpace()}
          />
          <button
            className="btn btn--primary"
            onClick={() => void spaceJoin.submitJoinSpace()}
            disabled={!spaceJoin.inviteCodeInput.trim() || spaceJoin.joinChecking}
          >
            {spaceJoin.joinChecking ? 'Checking…' : 'Join Space'}
          </button>
        </Modal>
      )}
    </>
  );
}
