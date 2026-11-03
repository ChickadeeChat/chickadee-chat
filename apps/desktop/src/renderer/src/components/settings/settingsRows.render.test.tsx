// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppTab } from './AppTab';
import { AudioTab } from './AudioTab';
import { ChatTab } from './ChatTab';
import { ConnectionTab } from './ConnectionTab';
import { FilesTab } from './FilesTab';
import { KeybindingsTab } from './KeybindingsTab';
import { NotificationsTab } from './NotificationsTab';
import { ProfileTab } from './ProfileTab';
import { ReactionsTab } from './ReactionsTab';
import { SfxTab } from './SfxTab';
import { SoundboardTab } from './SoundboardTab';
import { TtsTab } from './TtsTab';
import { UiTab } from './UiTab';
import { VideoTab } from './VideoTab';
import { ROWS } from './settingsRows';
import type { TabId } from './types';

vi.mock('../../lib/localCapture', async () => (await import('../../lib/localCaptureFake')).localCaptureFake);

afterEach(cleanup);

const TABS: Record<TabId, () => React.JSX.Element> = {
  profile: () => <ProfileTab />,
  audio: () => <AudioTab />,
  video: () => <VideoTab />,
  sfx: () => <SfxTab />,
  chat: () => <ChatTab onClearChatHistory={() => {}} />,
  tts: () => <TtsTab />,
  reactions: () => <ReactionsTab />,
  files: () => <FilesTab />,
  notifications: () => <NotificationsTab />,
  ui: () => <UiTab />,
  app: () => <AppTab />,
  keybindings: () => <KeybindingsTab />,
  soundboard: () => <SoundboardTab />,
  connection: () => <ConnectionTab />,
};

const DECLARED: Record<string, { tab: TabId; section?: string }> = ROWS;

/**
 * A search jump looks for its row only inside the row's declared section, so a
 * row drawn in another card lands the jump on the wrong one. Rendered, not read
 * from source, because a card's rows are often drawn by a child component; a
 * row its tab doesn't draw at first (a composite control, a mode-only row, an
 * unopened card tab) goes unchecked. One copy in the section is enough, as it
 * is for the jump: a row may be drawn twice on purpose.
 */
it.each(Object.entries(TABS))('the %s tab draws each of its rows inside the section it declares', (tab, draw) => {
  const { container } = render(draw());
  const placed = new Map<string, boolean>();
  for (const el of container.querySelectorAll('[data-row]')) {
    const id = el.getAttribute('data-row') ?? '';
    const row = DECLARED[id];
    if (row?.tab !== tab || !row.section) continue;
    placed.set(id, placed.get(id) === true || el.parentElement?.closest('[id^="section-"]')?.id === row.section);
  }
  expect([...placed].filter(([, ok]) => !ok).map(([id]) => `${id} -> ${DECLARED[id].section}`)).toEqual([]);
});
