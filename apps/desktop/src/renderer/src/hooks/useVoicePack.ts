import { useEffect, useState } from 'react';
import type { VoicePackStatus } from '../../../ipc/channels';
import { writeSetting } from '../lib/settings';

/** The speak-for-me voice pack: `status` is null until main answers. */
export function useVoicePack(): { status: VoicePackStatus | null; download: () => Promise<void>; remove: () => Promise<void> } {
  const [status, setStatus] = useState<VoicePackStatus | null>(null);
  useEffect(() => {
    const pack = window.chickadee?.voicePack;
    if (!pack) return;
    let live = true;
    void pack.status().then((s) => live && setStatus(s));
    const off = pack.onProgress(setStatus);
    return () => {
      live = false;
      off();
    };
  }, []);
  return {
    status,
    download: async () => {
      const next = await window.chickadee?.voicePack.download();
      if (next) setStatus(next);
    },
    remove: async () => {
      writeSetting('speakForMe', false);
      const next = await window.chickadee?.voicePack.remove();
      if (next) setStatus(next);
    },
  };
}
