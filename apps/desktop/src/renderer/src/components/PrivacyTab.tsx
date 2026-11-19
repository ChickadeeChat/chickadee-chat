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
const { updateHost = '', voicePackHost = '', reportHost = '', communityListHost = '' } = window.chickadee ?? {};
// An r2.dev host does not name Cloudflare on its own.
const hostLabel = (host: string): string => (host.endsWith('.r2.dev') ? `Cloudflare R2 (${host})` : host);
const FEED_HOSTS = [...new Set([updateHost, voicePackHost].filter(Boolean))].map(hostLabel);
const [feedTitle, feedWhat, feedWhen] =
  updateHost && voicePackHost
    ? ['Updates and voices', 'updates and the voice pack', 'checks for updates or downloads the voice pack']
    : updateHost
      ? ['Updates', 'updates', 'checks for updates']
      : ['Voices', 'the voice pack', 'downloads the voice pack'];
const many = FEED_HOSTS.length > 1;
const FEED_ROW: [string, string] = [
  feedTitle,
  `${FEED_HOSTS.join(' and ')} ${many ? 'serve' : 'serves'} ${feedWhat}, so ${many ? 'they see' : 'it sees'} your IP address when Chickadee ${feedWhen}.`,
];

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
      ['Which server', SIGNALING_HOSTS ? `A Space runs on its host's PC, on ours (${SIGNALING_HOSTS}), or on a server its members set.` : "A Space runs on its host's PC or on a server its members set."],
      ['A Space you host', 'Friends connect straight to your PC over an encrypted connection: networks in between see that they connect, not to which Space or room. Its invite code holds your PC’s addresses.'],
      ['Backup hosts', "Members a Space's owner lets keep it open. While one's PC serves the Space, it sees your IP address and which room you are in."],
      ...(STUN_HOSTS ? [['STUN servers', `${STUN_HOSTS} see your IP address while your PC looks for a direct path.`] as [string, string]] : []),
      ...(FEED_HOSTS.length ? [FEED_ROW] : []),
      ...(communityListHost ? [['Community list', `${communityListHost} serves the community server list, so it sees your IP address when Chickadee loads it.`] as [string, string]] : []),
    ],
  },
  {
    id: 'privacy-pc',
    title: 'On this PC',
    items: [
      ['What’s kept', 'Your settings and identity, chat history and whispers while you keep them, your soundboard sounds, the voice pack, an app log and your last 3 crash reports.'],
      ['Logs and crash reports', reportHost ? 'They stay on this PC unless you send a problem report.' : 'They stay on this PC.'],
      ['Erase chat', `Settings → ${TAB_LABELS[ROWS.savedMessages.tab]} → ${ROWS.savedMessages.label}. Turning off ${ROWS.whisperHistoryPersist.label} erases saved whispers.`],
      ['Uninstall', 'The uninstaller’s “Also delete my personal data” removes all of the above.'],
      ['Backups', `A settings backup holds your Space keys: anyone with it can join your Spaces and read their chat. A “${ROWS.moveIdentity.label}” file also lets them be you.`],
    ],
  },
  ...(!reportHost ? [] : [{
    id: 'privacy-reports',
    title: 'Problem reports',
    items: [
      ['Only on Send', 'Nothing is sent until you click Send in Report a problem.'],
      ['What’s in one', 'Your description, the email you give, app and system versions, recent app events and your settings with names, keys and server addresses removed, and the last crash report if you include it. Never chat messages, though a crash report may hold fragments of recent chat.'],
      ['Where it goes', 'Stored in the EU and filed in a private tracker.'],
      ['How long', 'Deleted after 90 days. To have one deleted sooner, send its Report ID through Report a problem.'],
    ],
  } satisfies Topic]),
  {
    id: 'privacy-contact',
    title: 'Contact',
    items: [
      ['Who runs Chickadee', 'AshesX.'],
      ...(reportHost ? [['Questions or deletion requests', 'Use Report a problem.'] as [string, string]] : []),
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
          {t.id === 'privacy-contact' && reportHost && (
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
