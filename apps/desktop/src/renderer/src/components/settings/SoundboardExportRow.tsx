import { useState } from 'react';
import { CircleAlert } from 'lucide-react';
import type { SoundboardExportRequest } from '@chickadee/shared';
import { useSoundboardLibrary } from '../../hooks/useSoundboardLibrary';
import { usePresence } from '../../hooks/usePresence';
import { readPresence } from '../../lib/presence';
import { SettingsRow } from './SettingsRow';
import { ROWS } from './settingsRows';

const sounds = (n: number): string => `${n} sound${n === 1 ? '' : 's'}`;

/** Copies clips out as MP3s; main picks the folder, writes it and reveals it. A group's own export is in its menu. */
export function SoundboardExportRow(): React.JSX.Element {
  const { clips } = useSoundboardLibrary();
  const peersHaveClips = usePresence((s) => s.peers.some((p) => p.soundboardClips.length > 0));
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<React.ReactNode>(null);

  function runExport(request: SoundboardExportRequest): void {
    setExporting(true);
    void window.chickadee?.soundboard.exportClips(request).then((result) => {
      setExporting(false);
      if (!result) return;
      const why = request.kind === 'synced' ? 'not synced yet' : "couldn't be copied";
      setNotice(
        result.skipped > 0 ? (
          <>
            <CircleAlert size={12} className="danger-mark" aria-hidden />
            Exported {sounds(result.exported)}, {result.skipped} {why}.
          </>
        ) : (
          `Exported ${sounds(result.exported)}.`
        ),
      );
    });
  }

  function exportSynced(): void {
    // Read at click time: a synced clip's name, owner and group live only in its owner's live manifest.
    const owners = readPresence().peers.map((p) => ({ name: p.displayName, clips: p.soundboardClips }));
    runExport({ kind: 'synced', owners });
  }

  return (
    <SettingsRow row={ROWS.soundExport} hint={notice}>
      <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
        <button className="seg-btn" disabled={clips.length === 0 || exporting} onClick={() => runExport({ kind: 'own' })}>
          Export my sounds…
        </button>
        <button className="seg-btn" disabled={!peersHaveClips || exporting} onClick={exportSynced}>
          Export synced sounds…
        </button>
      </div>
    </SettingsRow>
  );
}
