import { useState } from 'react';
import { Check, CircleAlert } from 'lucide-react';

import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { useSetting } from '../../hooks/useSetting';
import { readSetting, writeSettings } from '../../lib/settings';
import { adoptIdentity, exportSettings, identityIn, importSettings, ownedSpaceNames } from '../../lib/settingsBackup';
import { resetLayout } from '../../lib/panelLayout';
import { resetVolumes } from '../../lib/peerVolumes';
import { resetSettingsPatch, type IdentityBackup } from '@chickadee/shared';
import { ConfirmButton } from '../ConfirmButton';
import { SettingsRow } from './SettingsRow';
import { SettingsCard, SettingsCardStack } from './SettingsCard';
import { ToggleRow } from './ToggleRow';
import { SegmentedRow } from './SegmentedRow';
import { Toggle } from './Toggle';
import { ROWS } from './settingsRows';

// What main applied at this launch: it reads the same file before the renderer exists.
const LAUNCH_HW_ACCEL = readSetting('hardwareAcceleration');

function resetAppSettings(): void {
  // Derived from SETTING_RESET_POLICY rather than listed by hand: the list
  // this replaced had silently stopped resetting five preferences.
  writeSettings(resetSettingsPatch());
}

export function AppTab(): React.JSX.Element {
  const [notice, setNotice] = useState<{ row: 'backup' | 'move' | 'import'; text: string; ok?: boolean } | null>(null);
  const clearNotice = useDismissTimeout(() => setNotice(null));
  const showNotice = (row: 'backup' | 'move' | 'import', text: string, ok?: boolean): void => {
    setNotice({ row, text, ok });
    clearNotice.arm(4000);
  };
  const runExport = (identity: boolean) => (): void => {
    void window.chickadee?.settingsBackup?.exportJson?.(exportSettings(identity), identity).then((path) => {
      if (path) showNotice(identity ? 'move' : 'backup', 'Exported.');
    });
  };
  // A move file would make this PC someone else, so it asks once more before anything is written.
  const [moving, setMoving] = useState<{ text: string; identity: IdentityBackup; owned: string[] } | null>(null);
  const runImport = (): void => {
    void window.chickadee?.settingsBackup?.importJson?.().then(async (text) => {
      if (text == null) return;
      const identity = await identityIn(text);
      if (identity) setMoving({ text, identity, owned: ownedSpaceNames() });
      else {
        const result = importSettings(text);
        showNotice('import', result.text, result.ok);
      }
    });
  };
  const replaceIdentity = (): void => {
    if (!moving) return;
    importSettings(moving.text);
    adoptIdentity(moving.identity);
    void window.chickadee?.relaunch?.();
  };
  // A LIST would render raw userIds: unlike the trusted senders, these maps
  // snapshot no display name, so the honest control is a count plus one reset.
  const [hardwareAcceleration, setHardwareAcceleration] = useSetting('hardwareAcceleration');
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
          row={ROWS.hostOnly}
        />

        <ToggleRow
          row={ROWS.alwaysOnTop}
        />

        <SettingsRow row={ROWS.hardwareAcceleration}>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            {hardwareAcceleration !== LAUNCH_HW_ACCEL && (
              <button className="seg-btn" onClick={() => void window.chickadee?.relaunch?.()}>
                Restart now
              </button>
            )}
            <Toggle on={hardwareAcceleration} onClick={() => setHardwareAcceleration(!hardwareAcceleration)} />
          </div>
        </SettingsRow>

        <ToggleRow
          row={ROWS.rememberWindowBounds}
        />
      </SettingsCard>

      <SettingsCardStack>
        <SettingsCard id="section-app-backup">
          <SettingsRow row={ROWS.backupSettings} hint={notice?.row === 'backup' ? notice.text : undefined}>
            <button className="seg-btn" onClick={runExport(false)}>
              Export…
            </button>
          </SettingsRow>

          <SettingsRow row={ROWS.moveIdentity} hint={notice?.row === 'move' ? notice.text : undefined}>
            <button className="seg-btn" onClick={runExport(true)}>
              Export…
            </button>
          </SettingsRow>

          <SettingsRow
            row={ROWS.importBackup}
            hint={
              moving
                ? `Replace this PC's identity with the one in this file?${moving.owned.length ? ` You stop owning ${moving.owned.join(', ')}.` : ''}`
                : notice?.row === 'import' ? (
                  <>
                    {notice.ok ? <Check size={12} className="ok-mark" aria-hidden /> : <CircleAlert size={12} className="danger-mark" aria-hidden />}
                    {notice.text}
                  </>
                ) : undefined
            }
          >
            {moving ? (
              <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
                <button className="seg-btn" onClick={() => setMoving(null)}>
                  Cancel
                </button>
                <button className="seg-btn" onClick={replaceIdentity}>
                  Replace and restart
                </button>
              </div>
            ) : (
              <ConfirmButton
                className="seg-btn"
                confirmLabel="Confirm import?"
                onConfirm={runImport}
                armedTitle="Replaces your preferences with the file; Spaces are added, never removed"
              >
                Import…
              </ConfirmButton>
            )}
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
              onClick={() => flashDone('volumes', resetVolumes)}
              disabled={savedVolumeCount === 0 && done !== 'volumes'}
            >
              <DoneSwap done={done === 'volumes'}>Reset volume</DoneSwap>
            </button>
          </SettingsRow>

          <SettingsRow row={ROWS.resetSettings}>
            <ConfirmButton
              className="seg-btn btn--danger-soft"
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
        <Check size={12} />
        Done
      </span>
    </span>
  );
}
