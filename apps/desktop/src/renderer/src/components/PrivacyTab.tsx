import { Bug } from 'lucide-react';
import { endpointLabel } from '@chickadee/shared';
import { TopicCard, type Topic } from './HelpTab';
import { HOW_IT_WORKS } from './HowItWorks';
import { ROWS, TAB_LABELS } from './settings/settingsRows';
import { endpointsFor } from '../lib/spaces';
import { openModal } from '../lib/modals';

const SIGNALING_HOSTS = endpointsFor(undefined).map(endpointLabel).join(', ');
const STUN_HOSTS = (window.chickadee?.iceServers ?? [])
  .filter(({ urls }) => [urls].flat().every((u) => /^stuns?:/i.test(u)))
  .map(({ urls }) => String(urls).split(':')[1])
  .join(', ');

const PRIVACY_TOPICS: Topic[] = [
  {
    id: 'privacy-how',
    title: 'How Chickadee works',
    items: [
      ...HOW_IT_WORKS.map(({ title, line, detail }): [string, string] => [title, `${line} ${detail}`]),
      ['No analytics', 'Chickadee never reports how you use it.'],
    ],
  },
  {
    id: 'privacy-who',
    title: 'Who sees what',
    items: [
      ['People you call', 'Like most peer-to-peer games, people you call or swap files with see your IP address and your local network addresses.'],
      ['The signaling server', 'Sees your IP address, who is in which room, who talks, shares or sends files to whom, and roughly how long each message is. It can’t read messages, names, avatars, file names or Space and room names, and it logs no addresses.'],
      ['Which server', `A Space uses ours (${SIGNALING_HOSTS}) unless it was set up with its own.`],
      ['STUN servers', `${STUN_HOSTS} see your IP address while your PC looks for a direct path.`],
      ['Updates and voices', 'Cloudflare hosts updates and the voice pack, so it sees your IP address when Chickadee checks for updates or downloads the voice pack.'],
    ],
  },
  {
    id: 'privacy-pc',
    title: 'On this PC',
    items: [
      ['What’s kept', 'Your settings and identity, chat history and whispers while you keep them, your soundboard sounds, the voice pack, an app log and your last 3 crash reports.'],
      ['Logs and crash reports', 'They stay on this PC unless you send a problem report.'],
      ['Erase chat', `Settings → ${TAB_LABELS[ROWS.savedMessages.tab]} → ${ROWS.savedMessages.label}. Turning off ${ROWS.whisperHistoryPersist.label} erases saved whispers.`],
      ['Uninstall', 'The uninstaller’s “Also delete my personal data” removes all of the above.'],
      ['Backups', `A settings backup holds your Space keys: anyone with it can join your Spaces and read their chat. A “${ROWS.moveIdentity.label}” file also lets them be you.`],
    ],
  },
  {
    id: 'privacy-reports',
    title: 'Problem reports',
    items: [
      ['Only on Send', 'Nothing is sent until you click Send in Report a problem.'],
      ['What’s in one', 'Your description, the email you give, app and system versions, recent app events and your settings with names, keys and server addresses removed, and the last crash report if you include it. Never chat messages, though a crash report may hold fragments of recent chat.'],
      ['Where it goes', 'Stored in the EU and filed in a private tracker.'],
      ['How long', 'Deleted after 90 days. To have one deleted sooner, send its Report ID through Report a problem.'],
    ],
  },
  {
    id: 'privacy-contact',
    title: 'Contact',
    items: [
      ['Who runs Chickadee', 'AshesX.'],
      ['Questions or deletion requests', 'Use Report a problem.'],
    ],
  },
];

// Ids are prefixed: the sidebar resolves them with getElementById across the whole app.
export const PRIVACY_SECTIONS = PRIVACY_TOPICS.map(({ id, title }) => ({ id, title }));

export function PrivacyTab(): React.JSX.Element {
  return (
    <>
      {PRIVACY_TOPICS.map((t) => (
        <TopicCard key={t.id} {...t}>
          {t.id === 'privacy-contact' && (
            <button type="button" className="btn btn--secondary btn--block" onClick={() => openModal({ kind: 'report' })}>
              <Bug size={16} />
              <span>Report a problem</span>
            </button>
          )}
        </TopicCard>
      ))}
    </>
  );
}
