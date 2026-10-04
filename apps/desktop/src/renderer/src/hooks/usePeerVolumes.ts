import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { store, writeSetting } from '../lib/settings';
import { useSetting } from './useSetting';
import { readPresence, sameMembers, selectMembers } from '../lib/presence';
import { usePresence } from './usePresence';

interface VolumeStore {
  key: 'peerVolumes' | 'peerScreenVolumes';
  get: () => Record<string, number>;
  set: (userId: string, volume: number) => void;
  clear: () => void;
}

export interface PeerVolumes {
  volumes: Record<string, number>;
  handleVolumeChange: (peerId: string, volume: number) => void;
  togglePeerMute: (peerId: string) => void;
  togglePeerMuteByUserId: (uid: string) => void;
  mutedUserIds: Set<string>;
  /** Forgets every saved level, live and persisted — the one way to find a peer silenced by a stray click months ago. */
  resetAll: () => void;
}

// Per-peer playback volume + click-to-silence, generic over which persisted
// store backs it (voice vs. screen-share audio). Live values are keyed by
// session peer.id; persistence is keyed by stable userId so a boost sticks
// across restarts/reconnects. Silence is just volume 0 (no separate mute flag).
function usePeerVolumeControl(volumeStore: VolumeStore, onMuteOtherCue?: () => void): PeerVolumes {
  const members = usePresence(selectMembers, sameMembers);
  const [saved] = useSetting(volumeStore.key);
  const [volumes, setVolumes] = useState<Record<string, number>>({});

  // Read through a ref so the callbacks below stay identity-stable (deps []):
  // ParticipantTile's React.memo is what a changing callback would defeat.
  const volumesRef = useRef(volumes);
  volumesRef.current = volumes;

  // Manual per-peer volume: update the live (peerId-keyed) map and persist by
  // stable userId (a new peer.id is re-seeded on join by the hydrate effect below).
  const handleVolumeChange = useCallback((peerId: string, volume: number) => {
    setVolumes((prev) => ({ ...prev, [peerId]: volume }));
    const uid = readPresence().peers.find((p) => p.id === peerId)?.userId;
    if (uid) volumeStore.set(uid, volume);
  }, [volumeStore]);

  // Click-to-silence: mute = volume 0, remembering the pre-mute level (by
  // peer.id, session-only) so a later un-silence restores it. Reuses the volume
  // persistence path.
  const lastNonZeroVolumeRef = useRef<Record<string, number>>({});
  const togglePeerMute = useCallback(
    (peerId: string) => {
      const cur = volumesRef.current[peerId] ?? 1;
      if (cur > 0) {
        lastNonZeroVolumeRef.current[peerId] = cur;
        handleVolumeChange(peerId, 0);
      } else {
        handleVolumeChange(peerId, lastNonZeroVolumeRef.current[peerId] ?? 1);
      }
      onMuteOtherCue?.();
    },
    [handleVolumeChange, onMuteOtherCue],
  );

  // Stable userIds we've silenced (persisted volume 0), in the room or not:
  // drives the compact avatar mute overlay and the menu's muted state; plus a
  // userId->session-id bridge so the sidebar can mute by userId.
  const mutedUserIds = useMemo(
    () => new Set(Object.entries(saved).filter(([, v]) => v <= 0).map(([uid]) => uid)),
    [saved],
  );
  const togglePeerMuteByUserId = useCallback(
    (uid: string) => {
      const pid = members.find((p) => p.userId === uid)?.id;
      if (pid) {
        togglePeerMute(pid);
        return;
      }
      const cur = volumeStore.get()[uid] ?? 1;
      if (cur > 0) {
        lastNonZeroVolumeRef.current[uid] = cur;
        volumeStore.set(uid, 0);
      } else {
        volumeStore.set(uid, lastNonZeroVolumeRef.current[uid] ?? 1);
      }
      onMuteOtherCue?.();
    },
    [members, togglePeerMute, volumeStore, onMuteOtherCue],
  );

  const resetAll = useCallback(() => {
    setVolumes({});
    lastNonZeroVolumeRef.current = {};
    volumeStore.clear();
  }, [volumeStore]);

  // Hydrate per-peer volume from persisted (userId-keyed) values when peers
  // appear. Fill-missing-only so an in-session edit is never clobbered.
  useEffect(() => {
    const persisted = volumeStore.get();
    setVolumes((prev) => {
      let changed = false;
      const next = { ...prev };
      // Session ids survive room moves: a stale live level for a returning peer
      // would block the fill below from applying a level saved while they were away.
      const ids = new Set(members.map((p) => p.id));
      for (const id of Object.keys(next)) {
        if (!ids.has(id)) {
          delete next[id];
          changed = true;
        }
      }
      for (const p of members) {
        if (p.id in next) continue;
        const v = p.userId ? persisted[p.userId] : undefined;
        if (v !== undefined) {
          next[p.id] = v;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [members, volumeStore]);

  return { volumes, handleVolumeChange, togglePeerMute, togglePeerMuteByUserId, mutedUserIds, resetAll };
}

const VOICE_STORE: VolumeStore = {
  key: 'peerVolumes',
  get: store.getPeerVolumes,
  set: store.setPeerVolume,
  clear: () => writeSetting('peerVolumes', {}),
};
const SCREEN_STORE: VolumeStore = {
  key: 'peerScreenVolumes',
  get: store.getPeerScreenVolumes,
  set: store.setPeerScreenVolume,
  clear: () => writeSetting('peerScreenVolumes', {}),
};

export function usePeerVolumes(onMuteOtherCue?: () => void): PeerVolumes {
  return usePeerVolumeControl(VOICE_STORE, onMuteOtherCue);
}

// Same control, backing a peer's screen-share audio volume instead of their
// voice — fully independent (own persisted store, own live state, own
// click-to-silence memory). No SFX cue (that cue is a voice-mute social
// signal) and no mutedUserIds/togglePeerMuteByUserId — there's no sidebar
// affordance for screen-audio mute today.
export function usePeerScreenVolumes(): PeerVolumes {
  return usePeerVolumeControl(SCREEN_STORE);
}
