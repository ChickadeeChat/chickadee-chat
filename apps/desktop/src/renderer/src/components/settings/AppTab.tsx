import { useState } from 'react';

import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { useSetting } from '../../hooks/useSetting';
import { DEFAULTS, readSetting, writeSetting } from '../../lib/settings';
import { buildSettingsBackup, readSettingsBackup, type PersistedSettings } from '@chickadee/shared';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';
import { SegmentedRow } from './SegmentedRow';
import type { SettingsModalProps } from './types';

type AppTabProps = Pick<
  SettingsModalProps,
  | 'launchOnStartup' | 'onChangeLaunchOnStartup'
  | 'alwaysOnTop' | 'onChangeAlwaysOnTop'
  | 'rememberWindowBounds' | 'onChangeRememberWindowBounds' | 'onResetLayout'
  | 'onRemoveTrustedUser' | 'onResetPeerVolumes' | 'onImportSpaces'
> & {
  onResetSettings: () => void;
};

export function AppTab({
  launchOnStartup,
  onChangeLaunchOnStartup,
  alwaysOnTop,
  onChangeAlwaysOnTop,
  rememberWindowBounds,
  onChangeRememberWindowBounds,
  onResetLayout,
  onRemoveTrustedUser,
  onResetPeerVolumes,
  onImportSpaces,
  onResetSettings,
}: AppTabProps): React.JSX.Element {
  const [autoAcceptUsers] = useSetting('autoAcceptUsers');
  const [autoAcceptEnabled, onChangeAutoAcceptEnabled] = useSetting('autoAcceptEnabled');
  const [closeBehavior, onChangeCloseBehavior] = useSetting('closeBehavior');
  const [startMinimized, onChangeStartMinimized] = useSetting('startMinimized');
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
  const [importArmed, setImportArmed] = useState(false);
  const disarmImport = useDismissTimeout(() => setImportArmed(false));
  const importSettings = (): void => {
    if (!importArmed) {
      setImportArmed(true);
      disarmImport.arm(4000);
      return;
    }
    disarmImport.cancel();
    setImportArmed(false);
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
      // Same loop as Reset, so every useSetting subscriber updates live.
      for (const [key, value] of Object.entries(rest)) writeSetting(key as keyof PersistedSettings, value as never);
      if (spaces) onImportSpaces(spaces);
      showNotice(`Imported ${Object.keys(restored).length} settings.`);
    });
  };
  const [downloadDirectory, setDownloadDirectory] = useSetting('downloadDirectory');
  // A LIST would render raw userIds — unlike autoAcceptUsers, these maps snapshot
  // no display name — so the honest control is a count plus one reset.
  const [peerVolumes] = useSetting('peerVolumes');
  const [peerScreenVolumes] = useSetting('peerScreenVolumes');
  const savedVolumeCount = new Set([...Object.keys(peerVolumes), ...Object.keys(peerScreenVolumes)]).size;
  const [resetArmed, setResetArmed] = useState(false);
  const disarmReset = useDismissTimeout(() => setResetArmed(false));
  const onResetVolumesClick = (): void => {
    if (!resetArmed) {
      setResetArmed(true);
      disarmReset.arm(4000);
      return;
    }
    disarmReset.cancel();
    setResetArmed(false);
    onResetPeerVolumes();
  };
  // Reads the bridge directly rather than threading a prop through SettingsModal:
  // the picker is a picker, not a persistence round-trip (the SoundboardStorageRow precedent).
  const chooseFolder = (): void => {
    void window.chickadee?.fileTransfer?.chooseDownloadDirectory?.().then((dir) => {
      if (dir) setDownloadDirectory(dir);
    });
  };
  return (
    <>
      <SettingsSection id="section-app-window" title="Startup & Window" />

      <ToggleRow
        label="Launch on startup"
        hint="Start app when Windows boots."
        value={launchOnStartup}
        onChange={onChangeLaunchOnStartup}
      />

      <ToggleRow
        label="Start minimized"
        hint="Opens minimized to the taskbar on launch without taking focus."
        value={startMinimized}
        onChange={onChangeStartMinimized}
        nested
      />

      <SegmentedRow
        label="When closing the window"
        hint="Minimize to tray keeps voice connected."
        value={closeBehavior}
        onChange={onChangeCloseBehavior}
        options={[
          { value: 'quit', label: 'Quit app' },
          { value: 'tray', label: 'Minimize to tray' },
        ]}
      />

      <ToggleRow
        label="Always on top"
        hint="Pin window above other apps."
        value={alwaysOnTop}
        onChange={onChangeAlwaysOnTop}
      />

      <ToggleRow
        label="Remember window size & position"
        hint="Reopen the app where you left it."
        value={rememberWindowBounds}
        onChange={onChangeRememberWindowBounds}
      />

      <SettingsRow label="Reset layout & sizes" hint="Recenter the window and restore the sidebar and panels to default sizes.">
        <button className="btn" onClick={onResetLayout}>
          Reset Layout
        </button>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-app-files" title="File Sharing" />

      <ToggleRow
        label="Auto-accept files from trusted users"
        hint="Transfers from trusted users skip the prompt and save straight to the folder below."
        value={autoAcceptEnabled}
        onChange={onChangeAutoAcceptEnabled}
      />

      <SettingsRow
        label="Save received files to"
        hint={
          downloadDirectory ? (
            <><strong>{downloadDirectory}</strong>. Location for received files and default folder for save dialogs.</>
          ) : (
            'Your Downloads folder. Location for received files and default folder for save dialogs.'
          )
        }
      >
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          {downloadDirectory && (
            <button className="seg-btn" onClick={() => setDownloadDirectory('')}>
              Use Downloads
            </button>
          )}
          <button className="seg-btn" onClick={chooseFolder}>
            Change…
          </button>
        </div>
      </SettingsRow>

      <SettingsRow
        label="Trusted users"
        hint={
          autoAcceptUsers.length > 0
            ? 'Files from these users are accepted automatically.'
            : 'Tick "Always accept" on an incoming-file prompt to trust someone.'
        }
      >
        {autoAcceptUsers.length > 0 ? (
          <div className="mod-banlist">
            {autoAcceptUsers.map((u) => (
              <div key={u.userId} className="mod-row">
                <span className="mod-row__label" title={u.userId}>
                  {u.displayName || u.userId}
                </span>
                <button className="seg-btn" onClick={() => onRemoveTrustedUser(u.userId)}>
                  Remove
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-app-backup" title="Backup & Restore" />

      <SettingsRow
        label="Back up settings"
        hint={
          backupNotice ??
          'Export preferences, keybinds, profile, and Spaces to a file. Device and local machine settings are not included.'
        }
      >
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          <button className="seg-btn" onClick={exportSettings}>
            Export…
          </button>
          <button
            className={`seg-btn${importArmed ? ' seg-btn--armed-danger' : ''}`}
            onClick={importSettings}
            title={importArmed ? 'Replaces your preferences with the file; Spaces are added, never removed' : undefined}
          >
            {importArmed ? 'Confirm import' : 'Import…'}
          </button>
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-app-reset" title="Reset" />

      <SettingsRow
        label="Per-person volumes"
        hint={
          savedVolumeCount === 0
            ? 'No custom volume or silence levels saved.'
            : `${savedVolumeCount} custom volume ${savedVolumeCount === 1 ? 'level' : 'levels'} saved. Reset restores everyone to 100%.`
        }
      >
        <button
          className={`seg-btn${resetArmed ? ' seg-btn--armed-danger' : ''}`}
          onClick={onResetVolumesClick}
          disabled={savedVolumeCount === 0}
        >
          {resetArmed ? 'Confirm reset' : 'Reset volume'}
        </button>
      </SettingsRow>

      <SettingsRow
        label={<span style={{ color: 'var(--red)', fontWeight: 'var(--fw-2)' }}>Reset Application Settings</span>}
        hint="Restore settings to defaults. Profiles and Spaces are preserved."
      >
        <button className="btn btn--danger" onClick={onResetSettings}>
          Reset Settings
        </button>
      </SettingsRow>
    </>
  );
}
