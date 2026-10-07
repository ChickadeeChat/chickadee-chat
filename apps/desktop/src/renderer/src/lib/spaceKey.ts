import { keyMatchesMembers } from './chatCrypto';
import { readPresence, subscribePresence } from './presence';
import { playCue } from './sfx';
import { readSetting, store } from './settings';
import { patchSpace, spaceKeyFromCode } from './spaceRecord';
import { showToast } from './toasts';

const KEY_ACCEPTED_MS = 3000;
let adoptedAt = -Infinity;

/** How long the composer that replaced the key field still says the code was accepted (ms). */
export function keyAcceptedLeft(): number {
  return Math.max(0, adoptedAt + KEY_ACCEPTED_MS - Date.now());
}

/** Resolves true once the join to `spaceId` has its roster, false when that join is abandoned. */
function rosterArrived(spaceId: string): Promise<boolean> {
  return new Promise((resolve) => {
    // A new socket starts from an empty roster; a full one before that is the Space being left.
    let fresh = false;
    const stop = subscribePresence(() => {
      const { status, spacePresence } = readPresence();
      if (readSetting('activeSpaceId') !== spaceId || status === 'kicked' || status === 'error') {
        stop();
        resolve(false);
      } else if (spacePresence.length === 0) fresh = true;
      else if (fresh) {
        stop();
        resolve(true);
      }
    });
  });
}

/**
 * Saves a pasted Space key only once a member's whisper key vouches for it, so
 * a mistyped key never unlocks a composer whose lines nobody can open.
 * `afterJoin` waits for the roster of the join that the paste started.
 */
export async function adoptSpaceKey(spaceId: string, spaceKey: string, userId: string, afterJoin = false): Promise<boolean> {
  if (afterJoin && !(await rosterArrived(spaceId))) return false;
  const members = readPresence().spacePresence.map((p) => p.peer).filter((p) => p.userId !== userId);
  const match = await keyMatchesMembers(spaceKey, spaceId, members);
  if (match) {
    adoptedAt = Date.now();
    playCue('chat-unlocked');
    patchSpace(spaceId, { spaceKey });
  } else showToast(match === null ? 'Try again when an approved member is online' : "That key doesn't match this Space. Ask the Space owner for the current code");
  return !!match;
}

/** The key field's submit: resolves whether the active Space took the pasted invite code, toasting why not. */
export function enterInviteCode(code: string): Promise<boolean> {
  const spaceId = readSetting('activeSpaceId');
  if (!spaceId) return Promise.resolve(false);
  const result = spaceKeyFromCode(code, spaceId);
  if ('spaceKey' in result) return adoptSpaceKey(spaceId, result.spaceKey, store.getUserId());
  showToast(result.error);
  return Promise.resolve(false);
}
