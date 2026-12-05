import { useEffect } from 'react';
import { openModal } from '../lib/modals';
import { inviteCodeIn } from '../lib/spaceKey';

/** A chickadee-chat:// invite link, from this launch or a later one, opens Join with its code; joining stays the user's click. */
export function useInviteLinks(): void {
  useEffect(() => {
    const take = (): void =>
      void window.chickadee?.takeInviteLink?.().then((link) => {
        const code = link && inviteCodeIn(link);
        // One without a #join= fragment comes back whole, and carries no invite.
        if (code && code !== link) openModal({ kind: 'spaceSetup', action: 'join', code });
      });
    take();
    return window.chickadee?.onInviteLink?.(take);
  }, []);
}
