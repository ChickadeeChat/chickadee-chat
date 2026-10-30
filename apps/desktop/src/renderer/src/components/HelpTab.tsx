import { SettingsCard } from './settings/SettingsCard';
import { ROWS } from './settings/settingsRows';

const HELP_TOPICS: { title: string; items: [term: string, text: string][] }[] = [
  {
    title: 'How Chickadee works',
    items: [
      ['Direct', 'Voice, video and files go straight between your PC and your friends’ PCs. A small signaling server introduces you and never carries them.'],
      ['Encrypted', 'Messages, whispers, chat images, reactions and everyone’s name, avatar and status are end-to-end encrypted with the Space’s invite code, so the server can’t read them. It still sees Space and room names and who whispers whom.'],
      ['Your address', 'Like most peer-to-peer games, people you call or swap files with can see your IP address.'],
      ['No accounts', 'Your identity lives on this PC. To switch PCs, use Move to another PC in Settings → App.'],
      ['Strict networks', 'Some networks block direct connections. If someone shows “can’t connect”, one of you can try another network.'],
      ['Windows only', 'Friends need a Windows PC to join.'],
    ],
  },
  {
    title: 'Getting started',
    items: [
      ['Join a Space', 'Click the Space banner, choose Join and paste the invite code a friend sent you. No account needed.'],
      ['Invite friends', 'Click the Space banner and choose Invite Code to copy it, then send it to your friends.'],
      ['Make a room', 'Use the + beside Rooms. Every member can make one room; the Space Owner manages them all.'],
      ['Find a setting', `Open Settings from the logo menu in the title bar (or ${ROWS.shortcutSettings.shortcut}) and type in its search box.`],
    ],
  },
  {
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
    title: 'Video & screen share',
    items: [
      ['Share', 'Use the video button in the control bar. Its ▲ menu switches between Screen and Camera and sets resolution and frame rate.'],
      ['Game audio', 'Sharing a window sends only that app’s sound. Sharing a whole screen sends all system sound, so wear headphones.'],
      ['The stage', 'One stream at a time gets the big view. A screen share takes it; spotlight your camera from your own tile.'],
      ['Watch', `Video is opt-in: click Watch to start receiving it. ${ROWS.shortcutFillScreen.shortcut} fills the screen, ${ROWS.shortcutClose.shortcut} exits.`],
    ],
  },
  {
    title: 'Chat',
    items: [
      ['Space and room chat', 'Space chat reaches the whole Space, room chat only your room. Toggle the panel from the title bar.'],
      ['Images', 'Paste an image, drop it on the chat, or use the + button by the message box.'],
      ['Replies and mentions', `Hover a message to reply to it; type @ to mention someone. ${ROWS.shortcutChatSearch.shortcut} searches the chat.`],
      ['Whispers', 'Message one or a few people privately: click or right-click someone in Users, use + → Whisper to, open the Whispers tab, or type /w to pick someone (on the Room tab, someone in your room). /r answers the last whisper.'],
      ['Reactions', 'The React button in the control bar floats an emoji over your tile.'],
      ['Read aloud', 'Have messages spoken in Settings → Chat → Text-to-Speech.'],
    ],
  },
  {
    title: 'Files',
    items: [
      ['Send files', 'Drop files onto a name in Users, or use the send button that appears on hover. Up to 32 at once.'],
      ['Trusted senders', 'Right-click someone → Trusted File Sender to accept their files without a prompt.'],
      ['Shared folder', 'Share a folder in Settings → File sharing; others browse it from the folder button on your name.'],
      ['Speed limits', 'Cap upload and download speed in Settings → File sharing.'],
    ],
  },
  {
    title: 'Soundboard',
    items: [
      ['Open it', 'Click the music note in the title bar while you are in a room.'],
      ['Play a sound', 'Click a tile and everyone in the room hears it.'],
      ['Add your own', 'The gear in the panel opens the Sound catalog, where you add clips.'],
      ['Hotkeys and MIDI', 'Bind keys or MIDI pads in Settings → Soundboard → Trigger positions.'],
      ['Too noisy?', 'Right-click someone → Mute soundboard.'],
    ],
  },
  {
    title: 'Owners & moderators',
    items: [
      ['Space Owner (gold crown)', 'Kicks, bans, locks the Space or its rooms, renames and styles the Space, and can hand ownership on.'],
      ['Room Moderator (silver crown)', 'Whoever has been in the room longest. Can kick from the room, lock it and mute someone’s soundboard there.'],
      ['Lock the Space', 'Space Settings → Moderation. Newcomers can’t join with the code; existing members still can.'],
      ['Lock a room', 'Right-click the room. Nobody new can join until everyone has left.'],
    ],
  },
  {
    title: 'Window & layout',
    items: [
      ['Mini sidebar', 'Drag the sidebar edge narrow, or double-click it.'],
      ['Compact dock', 'The collapse button in the title bar shrinks the app to just the sidebar.'],
      ['Panels', 'Drag the edges of the sidebar, chat and soundboard to resize them. Choose their sides in Settings → User interface.'],
      ['Backup', 'Export or import all your settings in Settings → System.'],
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

export function HelpTab(): React.JSX.Element {
  return (
    <>
      {HELP_TOPICS.map(({ title, items }) => (
        <SettingsCard key={title} title={title}>
          <dl className="help-items">
            {items.map(([term, text]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </SettingsCard>
      ))}
      <SettingsCard title="Shortcuts" wide>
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
