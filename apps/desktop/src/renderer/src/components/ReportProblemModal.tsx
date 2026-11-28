import { useEffect, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { REPORT_LIMITS, type ReportSendError, type ReportStatus } from '@chickadee/shared';
import { logPlaybackStats } from '../lib/audioContext';
import { copyText } from '../lib/clipboard';
import { checkNetwork } from '../lib/natCheck';
import { Modal } from './Modal';
import { SettingsRow } from './settings/SettingsRow';
import { Toggle } from './settings/Toggle';

const ERROR_COPY: Record<ReportSendError, string> = {
  'not-configured': "Problem reports aren't set up in this build.",
  offline: "Couldn't reach the report server. Check your connection and try again.",
  'rate-limited': 'Too many reports from this network. Try again in a minute.',
  'too-large': 'The report is too large. Try again without the crash report.',
  closed: 'Problem reports are closed. Open an issue on GitHub instead.',
  failed: "The report server didn't accept it. Try again later.",
};

type Phase = 'edit' | 'sending' | { id: string } | { error: ReportSendError };

/** Review what a report holds (Show files), then send it; the dialog ends on the returned report ID. */
export function ReportProblemModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [description, setDescription] = useState('');
  const [contact, setContact] = useState('');
  const [includeLogs, setIncludeLogs] = useState(true);
  const [includeCrash, setIncludeCrash] = useState(true);
  const [status, setStatus] = useState<ReportStatus | null>(null);
  const [phase, setPhase] = useState<Phase>('edit');

  useEffect(() => {
    void window.chickadee.report.status().then(setStatus);
    // Puts the `[net]` and `[audio]` lines in the log this report carries.
    void checkNetwork(window.chickadee.iceServers ?? []);
    logPlaybackStats();
    // What Show files wrote holds an unscrubbed crash dump, so it goes with the dialog.
    return () => void window.chickadee.report.discard();
  }, []);

  const sending = phase === 'sending';
  const draft = { description, contact, includeLogs, includeCrash: includeCrash && !!status?.crashAt };

  async function send(): Promise<void> {
    setPhase('sending');
    const result = await window.chickadee.report.send(draft);
    setPhase(result);
  }

  if (typeof phase === 'object' && 'id' in phase) {
    return (
      <Modal title="Report a problem" onClose={onClose}>
        <div className="report-modal">
          <p>Thanks, your report was sent.</p>
          <SettingsRow label={`Report ID · ${phase.id}`}>
            <button className="btn btn--secondary btn--compact" onClick={() => void copyText(phase.id)}>
              Copy
            </button>
          </SettingsRow>
          <button className="btn btn--primary" onClick={onClose}>
            Close
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Report a problem" onClose={onClose}>
      <div className="report-modal">
        <label className="field">
          <span>What happened?</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What were you doing, and what went wrong?"
            maxLength={REPORT_LIMITS.descriptionChars}
            rows={5}
            autoFocus
          />
        </label>
        <label className="field">
          <span>Email (optional)</span>
          <input
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            type="email"
            placeholder="you@example.com"
            maxLength={REPORT_LIMITS.contactChars}
          />
        </label>
        <SettingsRow label="Include logs" hint="Recent app events, with names, keys and server addresses removed">
          <Toggle on={includeLogs} onClick={() => setIncludeLogs((v) => !v)} />
        </SettingsRow>
        {status?.crashAt && (
          <SettingsRow
            label="Include crash report"
            hint={`From ${new Date(status.crashAt).toLocaleString()} · May include fragments of memory, such as recent chat`}
          >
            <Toggle on={includeCrash} onClick={() => setIncludeCrash((v) => !v)} />
          </SettingsRow>
        )}
        {typeof phase === 'object' && 'error' in phase && (
          <span className="field-error">
            <CircleAlert size={12} className="danger-mark" aria-hidden />
            {ERROR_COPY[phase.error]}
          </span>
        )}
        <div className="report-modal__actions">
          <button className="btn btn--secondary" disabled={sending} onClick={() => void window.chickadee.report.preview(draft)}>
            Show files
          </button>
          <button className="btn btn--primary" disabled={sending || !description.trim()} onClick={() => void send()}>
            {sending ? 'Sending…' : 'Send'}
          </button>
        </div>
        <span className="hint">Nothing is sent until you click Send.</span>
      </div>
    </Modal>
  );
}
