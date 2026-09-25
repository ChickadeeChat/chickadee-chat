import {
  PEER_MIRRORS,
  type ClientMessage,
  type JoinMirrorFields,
  type MirrorPayload,
  type PeerMirrorType,
} from '@chickadee/shared';

/**
 * How long a mirror is held back before it reaches the wire, in ms. The
 * soundboard manifest fans out to every member of the Space and re-plans sync on
 * each of them, and toggling clips one at a time is a burst by nature. Holding it
 * back is safe because retraction is enforced by LOCAL gates, not by what peers
 * currently believe, and the join reads the latest value at once.
 */
const SEND_DELAY_MS: Partial<Record<PeerMirrorType, number>> = { 'soundboard-manifest-state': 300 };

export type SetMirror = <T extends PeerMirrorType>(type: T, payload: MirrorPayload<T>) => void;

export interface LocalPeer {
  /** Records one of this client's mirrors; it reaches the socket whenever it differs from what that socket was told. */
  set: SetMirror;
  /** A socket just opened: the mirror fields for its join, which is all that socket has been told. */
  open: () => JoinMirrorFields;
}

/**
 * This client's own Peer as the server should hold it: the latest value of
 * every mirror it owns, and what the current socket has been told of each.
 * Compared by value, so setting what is already there sends nothing, and a
 * change undone before a held-back send goes out sends nothing either.
 */
export function createLocalPeer(send: (message: ClientMessage) => void): LocalPeer {
  const current = new Map<PeerMirrorType, { payload: object; key: string }>();
  const told = new Map<PeerMirrorType, string>();
  const timers = new Map<PeerMirrorType, ReturnType<typeof setTimeout>>();

  const flush = (type: PeerMirrorType): void => {
    const entry = current.get(type);
    if (!entry || told.get(type) === entry.key) return;
    // Marked even with no socket open to take it: the next open starts over.
    told.set(type, entry.key);
    send({ type, ...entry.payload } as ClientMessage);
  };

  return {
    set: (type, payload) => {
      const key = JSON.stringify(payload);
      if (current.get(type)?.key === key) return;
      current.set(type, { payload, key });
      const delay = SEND_DELAY_MS[type];
      if (delay === undefined) {
        flush(type);
        return;
      }
      clearTimeout(timers.get(type));
      timers.set(type, setTimeout(() => flush(type), delay));
    },
    open: () => {
      told.clear();
      const fields: JoinMirrorFields = {};
      for (const [type, { payload, key }] of current) {
        const toJoin = PEER_MIRRORS[type].join as ((p: object) => JoinMirrorFields) | undefined;
        if (!toJoin) continue;
        Object.assign(fields, toJoin(payload));
        told.set(type, key);
      }
      return fields;
    },
  };
}
