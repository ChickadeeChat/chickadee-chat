import { useEffect } from 'react';
import { generateTrayIcon } from '../lib/trayIcon';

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
      if (url) window.chickadee?.setTrayIcon?.(url);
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
