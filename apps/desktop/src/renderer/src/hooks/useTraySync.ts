import { useEffect } from 'react';
import { generateThumbarIcons, generateTrayIcon } from '../lib/trayIcon';

interface UseSyncOpts {
  currentRoomLabel: string | null;
  muted: boolean;
  deafened: boolean;
  handleToggleMic: () => void;
  toggleDeafen: () => void;
}

export function useTraySync({ currentRoomLabel, muted, deafened, handleToggleMic, toggleDeafen }: UseSyncOpts): void {
  useEffect(() => {
    void generateTrayIcon().then((url) => {
      const thumbar = generateThumbarIcons();
      if (url && thumbar) window.chickadee?.setTrayIcon?.(url, thumbar);
    });
  }, []);

  useEffect(() => {
    window.chickadee?.setTrayState?.({ room: currentRoomLabel, muted, deafened });
  }, [currentRoomLabel, muted, deafened]);

  useEffect(() => {
    return window.chickadee?.onTrayMute?.(() => handleToggleMic());
  }, [handleToggleMic]);

  useEffect(() => {
    return window.chickadee?.onTrayDeafen?.(() => toggleDeafen());
  }, [toggleDeafen]);
}
