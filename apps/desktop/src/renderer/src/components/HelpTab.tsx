import { SettingsCard } from './settings/SettingsCard';
import { ROWS, TAB_LABELS } from './settings/settingsRows';

export type Topic = { id: string; title: string; items: [term: string, text: string][] };

export function TopicCard({ id, title, items, children }: Topic & { children?: React.ReactNode }): React.JSX.Element {
  return (
    <SettingsCard id={id} title={title}>
      <dl className="help-items">
        {items.map(([term, text]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {children}
    </SettingsCard>
  );
}

const HELP_TOPICS: Topic[] = [
  {
    id: 'help-start',
    title: 'Getting started',
    items: [
      ['Join a Space', 'Click the Space banner, choose Join and paste the invite code a friend sent you. No account needed.'],
      ['Invite friends', 'Click the Space banner and choose Invite Code to copy it, or the send button beside it for a message with the download page, then send it to your friends. They need a Windows PC, and the installer shows a SmartScreen warning: More info → Run anyway.'],
      ['Make a Space', 'Click the Space banner and choose Add Space. You become its Space Owner.'],
      ['Switch Spaces', 'Click the Space banner and pick another Space.'],
      ['Leave a Space', 'Space banner → Space Settings → Leave Space. The Space Owner sees Delete Space instead.'],
      ['Make a room', 'Use the + beside Rooms. Every member can make one room; the Space Owner manages them all.'],
      ['Find a setting', `Open Settings from the logo menu in the title bar (or ${ROWS.shortcutSettings.shortcut}) and type in its search box.`],
    ],
  },
  {
    id: 'help-voice',
    title: 'Voice',
    items: [
      ['Mute and deafen', 'Use the buttons in the control bar at the bottom of the room.'],
      ['Push-to-talk', 'Click Voice in the control bar to switch, then set a key in Settings → Keybindings. No key is set by default.'],
      ['Hotkeys anywhere', 'Push-to-talk, mute and deafen keys work in-game and while minimized. Pick keys your games don’t use.'],
      ['Someone too loud?', 'Right-click their name or hover their tile to set their volume (0–200%) or mute them just for you.'],
      ['Status', 'Click your avatar in the control bar to go Away, Do Not Disturb or set a custom status.'],
    ],
  },
  {
    id: 'help-video',
    title: 'Video & screen share',
    items: [
      ['Share', 'Use the video button in the control bar. Its ▲ menu switches between Screen and Camera and sets resolution and frame rate.'],
      ['Game audio', 'Sharing a window sends only that app’s sound. Sharing a whole screen sends all system sound, so wear headphones.'],
      ['The stage', 'One stream at a time gets the big view. A screen share takes it; spotlight your camera from your own tile.'],
      ['Watch', `Video is opt-in: click Watch to start receiving it. ${ROWS.shortcutFillScreen.shortcut} fills the screen, ${ROWS.shortcutClose.shortcut} exits.`],
    ],
  },
  {
    id: 'help-chat',
    title: 'Chat',
    items: [
      ['Space and room chat', 'Space chat reaches the whole Space, room chat only your room. Toggle the panel from the title bar.'],
      ['Images', 'Paste an image, drop it on the chat, or use the + button by the message box.'],
      ['Replies and mentions', `Hover a message to reply to it; type @ to mention someone. ${ROWS.shortcutChatSearch.shortcut} searches the chat.`],
      ['Edit or delete', 'Hover or right-click your own message.'],
      ['Commands', 'Type / at the start of a message to see every command, like /roll for dice.'],
      ['Whispers', 'Message one or a few people privately: click or right-click someone in Users, use + → Whisper to, open the Whispers tab, or type /w to pick someone (on the Room tab, someone in your room). /r answers the last whisper.'],
      ['Reactions', 'The React button in the control bar floats an emoji over your tile.'],
      ['Read aloud', 'Have messages spoken in Settings → Text-to-speech.'],
      ['Can’t talk?', `${ROWS.speakForMe.label} in Settings → ${TAB_LABELS[ROWS.speakForMe.tab]} speaks your room messages into the call.`],
    ],
  },
  {
    id: 'help-files',
    title: 'Files',
    items: [
      ['Send files', 'Drop files onto a name in Users, or use the send button that appears on hover. Up to 32 at once.'],
      ['Trusted senders', 'Right-click someone → File sharing → Trusted File Sender to accept their files without a prompt.'],
      ['Shared folder', 'Share a folder in Settings → File sharing; others browse it from the folder button on your name. Right-click someone → File sharing → Trusted Folder Viewer to let them browse without asking.'],
      ['Speed limits', 'Cap upload and download speed in Settings → File sharing.'],
    ],
  },
  {
    id: 'help-soundboard',
    title: 'Soundboard',
    items: [
      ['Open it', 'Click the music note in the title bar while you are in a room.'],
      ['Play a sound', 'Click a tile and everyone in the room hears it.'],
      ['Add your own', 'The gear in the panel opens the Sound catalog, where you add clips.'],
      ['Hotkeys and MIDI', 'Bind keys or MIDI pads in Settings → Soundboard → Trigger positions.'],
      ['Too noisy?', 'Right-click someone → Mute → Mute soundboard.'],
    ],
  },
  {
    id: 'help-moderation',
    title: 'Owners & moderators',
    items: [
      ['Space Owner (gold crown)', 'Kicks, bans, locks the Space or its rooms, renames and styles the Space, can move it to a new Space, and can hand ownership on.'],
      ['Room Moderator (silver crown)', 'Whoever has been in the room longest. Can kick from the room, lock it and mute someone’s soundboard there.'],
      ['Lock the Space', 'Space Settings → Moderation. Newcomers can’t join with the code; existing members still can.'],
      ['Lock a room', 'Right-click the room. Nobody new can join until everyone has left.'],
    ],
  },
  {
    id: 'help-window',
    title: 'Window & layout',
    items: [
      ['Mini sidebar', 'Drag the sidebar edge narrow, or double-click it.'],
      ['Compact dock', 'The collapse button in the title bar shrinks the app to just the sidebar.'],
      ['Panels', 'Drag the edges of the sidebar, chat and soundboard to resize them. Choose their sides in Settings → User interface.'],
      ['Backup', 'Export or import all your settings in Settings → System.'],
    ],
  },
  {
    id: 'help-troubleshooting',
    title: 'Troubleshooting',
    items: [
      [
        'Friends can’t join your Space',
        `Settings → ${TAB_LABELS[ROWS.hostPortMapping.tab]} → Reachability says why and what to do. Usually: turn on UPnP in your router, and allow Chickadee through Windows Firewall.`,
      ],
      [
        'Can’t connect',
        `Some networks block direct connections. If someone shows “can’t connect”, one of you can try another network. Settings → ${TAB_LABELS[ROWS.networkCheck.tab]} → ${ROWS.networkCheck.label} tests yours.`,
      ],
      ['Friends hear themselves', `Your mic picks up your speakers. Wear headphones, or turn on Settings → ${TAB_LABELS[ROWS.echoCancellation.tab]} → ${ROWS.echoCancellation.label}.`],
      ['No sound in a share', `Tick the audio box when you pick what to share. Settings → ${TAB_LABELS[ROWS.screenShareAudio.tab]} → ${ROWS.screenShareAudio.label} sets its default.`],
      ['Keys don’t work in a game', 'A game run as administrator hides its keys from Chickadee. Run it normally, or use voice activity or a MIDI key.'],
    ],
  },
];

const SHORTCUTS = [
  ROWS.shortcutSettings,
  ROWS.shortcutFocusChat,
  ROWS.shortcutChatSearch,
  ROWS.shortcutSendMessage,
  ROWS.shortcutNewLine,
  ROWS.shortcutMention,
  ROWS.shortcutFillScreen,
  ROWS.shortcutClose,
];

const SHORTCUTS_SECTION = { id: 'help-shortcuts', title: 'Shortcuts' };

// Ids are prefixed: the sidebar resolves them with getElementById across the whole app.
export const HELP_SECTIONS = [...HELP_TOPICS.map(({ id, title }) => ({ id, title })), SHORTCUTS_SECTION];

export function HelpTab(): React.JSX.Element {
  return (
    <>
      {HELP_TOPICS.map((t) => (
        <TopicCard key={t.id} {...t} />
      ))}
      <SettingsCard id={SHORTCUTS_SECTION.id} title={SHORTCUTS_SECTION.title} wide>
        <dl className="help-shortcuts">
          {SHORTCUTS.map((row) => (
            <div key={row.id}>
              <dt>
                <kbd className="kbd">{row.shortcut}</kbd>
              </dt>
              <dd>{row.label}</dd>
            </div>
          ))}
        </dl>
      </SettingsCard>
    </>
  );
}
