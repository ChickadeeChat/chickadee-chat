import { useState } from 'react';
import { Check } from 'lucide-react';

import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { useSetting } from '../../hooks/useSetting';
import { DEFAULTS, readSetting, writeSettings } from '../../lib/settings';
import { resetLayout } from '../../lib/panelLayout';
import { importSpaces } from '../../lib/spaceRecord';
import { buildSettingsBackup, readSettingsBackup, resetSettingsPatch, type PersistedSettings } from '@chickadee/shared';
import { ConfirmButton } from '../ConfirmButton';
import { SettingsRow } from './SettingsRow';
import { SettingsCard, SettingsCardStack } from './SettingsCard';
import { ToggleRow } from './ToggleRow';
import { SegmentedRow } from './SegmentedRow';
import { ROWS } from './settingsRows';

interface AppTabProps {
  /** Clears every saved per-person voice AND screen-audio level, live maps included. */
  onResetPeerVolumes: () => void;
}

function resetAppSettings(): void {
  // Derived from SETTING_RESET_POLICY rather than listed by hand: the list
  // this replaced had silently stopped resetting five preferences.
  writeSettings(resetSettingsPatch());
}

export function AppTab({ onResetPeerVolumes }: AppTabProps): React.JSX.Element {
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const clearBackupNotice = useDismissTimeout(() => setBackupNotice(null));
  const showNotice = (text: string): void => {
    setBackupNotice(text);
    clearBackupNotice.arm(4000);
  };
  // The renderer serialises: it holds the live cache and the export policy, so
  // main only ever sees opaque JSON.
  const exportSettings = (): void => {
    const snapshot = Object.fromEntries(
      (Object.keys(DEFAULTS) as (keyof PersistedSettings)[]).map((key) => [key, readSetting(key)]),
    ) as unknown as PersistedSettings;
    const json = JSON.stringify(buildSettingsBackup(snapshot), null, 2);
    void window.chickadee?.settingsBackup?.exportJson?.(json).then((path) => {
      if (path) showNotice('Exported.');
    });
  };
  const runImport = (): void => {
    void window.chickadee?.settingsBackup?.importJson?.().then((text) => {
      if (text == null) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        showNotice('That file is not valid JSON.');
        return;
      }
      const restored = readSettingsBackup(parsed);
      if (!restored) {
        showNotice('That file is not a Chickadee settings backup.');
        return;
      }
      const { spaces, ...rest } = restored;
      // Through the store, like Reset, so subscribers update live and setting effects run.
      writeSettings(rest);
      if (spaces) importSpaces(spaces);
      showNotice(`Imported ${Object.keys(restored).length} settings.`);
    });
  };
  // A LIST would render raw userIds — unlike the trusted senders, these maps
  // snapshot no display name — so the honest control is a count plus one reset.
  const [peerVolumes] = useSetting('peerVolumes');
  const [peerScreenVolumes] = useSetting('peerScreenVolumes');
  const savedVolumeCount = new Set([...Object.keys(peerVolumes), ...Object.keys(peerScreenVolumes)]).size;
  const [done, setDone] = useState<'layout' | 'volumes' | null>(null);
  const clearDone = useDismissTimeout(() => setDone(null));
  const flashDone = (which: 'layout' | 'volumes', reset: () => void): void => {
    reset();
    setDone(which);
    clearDone.arm(1500);
  };
  return (
    <>
      <SettingsCard id="section-app-window">
        <ToggleRow
          row={ROWS.launchOnStartup}
        />

        <ToggleRow
          row={ROWS.startMinimized}
          nested
        />

        <SegmentedRow
          row={ROWS.closeBehavior}
          options={[
            { value: 'quit', label: 'Quit app' },
            { value: 'tray', label: 'Minimize to tray' },
          ]}
        />

        <ToggleRow
          row={ROWS.alwaysOnTop}
        />

        <ToggleRow
          row={ROWS.rememberWindowBounds}
        />
      </SettingsCard>

      <SettingsCardStack>
        <SettingsCard id="section-app-backup">
          <SettingsRow row={ROWS.backupSettings} hint={backupNotice}>
            <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
              <button className="seg-btn" onClick={exportSettings}>
                Export…
              </button>
              <ConfirmButton
                className="seg-btn"
                iconSize={13}
                confirmLabel="Confirm import?"
                onConfirm={runImport}
                armedTitle="Replaces your preferences with the file; Spaces are added, never removed"
              >
                Import…
              </ConfirmButton>
            </div>
          </SettingsRow>
        </SettingsCard>

        <SettingsCard id="section-app-reset">
          <SettingsRow row={ROWS.resetLayout}>
            <button className="seg-btn" onClick={() => flashDone('layout', resetLayout)}>
              <DoneSwap done={done === 'layout'}>Reset layout</DoneSwap>
            </button>
          </SettingsRow>

          <SettingsRow
            row={ROWS.peerVolumes}
            hint={
              savedVolumeCount === 0
                ? 'No custom volume or silence levels saved.'
                : `${savedVolumeCount} custom volume ${savedVolumeCount === 1 ? 'level' : 'levels'} saved. Reset restores everyone to 100%.`
            }
          >
            {/* Stays enabled while it says Done, or the reset reads as a click that did nothing. */}
            <button
              className="seg-btn"
              onClick={() => flashDone('volumes', onResetPeerVolumes)}
              disabled={savedVolumeCount === 0 && done !== 'volumes'}
            >
              <DoneSwap done={done === 'volumes'}>Reset volume</DoneSwap>
            </button>
          </SettingsRow>

          <SettingsRow row={ROWS.resetSettings}>
            <ConfirmButton
              className="seg-btn btn--danger-soft"
              iconSize={13}
              confirmLabel="Confirm reset?"
              onConfirm={resetAppSettings}
            >
              Reset Settings
            </ConfirmButton>
          </SettingsRow>
        </SettingsCard>
      </SettingsCardStack>
    </>
  );
}

/** Both labels share one grid cell, so the button keeps the wider one's size and never shifts. */
function DoneSwap({ done, children }: { done: boolean; children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="done-swap">
      <span className={done ? 'done-swap--off' : undefined} aria-hidden={done}>
        {children}
      </span>
      <span className={done ? undefined : 'done-swap--off'} aria-hidden={!done}>
        <Check size={13} />
        Done
      </span>
    </span>
  );
}
