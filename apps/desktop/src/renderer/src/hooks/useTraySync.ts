import { useEffect } from 'react';
import { generateThumbarIcons, generateTrayIcon } from '../lib/trayIcon';
import { useMicOff } from '../lib/mute';
import { useDeafened } from '../lib/deafen';

/** The tray's clicks land in `useVoiceGate`; `muted` is the composite on purpose, so the tooltip reads "Muted · Deafened" while deafened. */
export function useTraySync(roomLabel: string | null): void {
  const muted = useMicOff();
  const deafened = useDeafened();

  useEffect(() => {
    void generateTrayIcon().then((url) => {
      const thumbar = generateThumbarIcons();
      if (url && thumbar) window.chickadee?.setTrayIcon?.(url, thumbar);
    });
  }, []);

  useEffect(() => {
    window.chickadee?.setTrayState?.({ room: roomLabel, muted, deafened });
  }, [roomLabel, muted, deafened]);
}
