// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PersistedSettings } from '@chickadee/shared';
import { writeSetting } from '../../lib/settings';
import { TtsTab } from './TtsTab';
import { ROWS } from './settingsRows';

const status = vi.hoisted(() => ({ current: null as { pack: { state: string }; engine: string } | null }));
vi.mock('../../lib/speechStatus', () => ({
  useSpeechStatus: (select: (s: typeof status.current) => unknown) => select(status.current),
  readSpeechStatus: () => status.current,
  subscribeSpeechStatus: () => () => {},
  downloadVoicePack: vi.fn(),
  removeVoicePack: vi.fn(),
}));
vi.mock('../../lib/speechPreview', () => ({
  stopSpeechPreview: vi.fn(),
  testPackVoice: vi.fn(),
  testWindowsVoice: vi.fn(),
  useSpeechPreview: () => false,
}));

afterEach(cleanup);

const OWN_HINT = ROWS.chatTtsVoice.hint;

it.each<[string, PersistedSettings['chatTtsVoice'], string, string, string]>([
  ['a voice pack voice the engine cannot speak says why', 'Rose', 'ready', 'failed', "Voice engine didn't start"],
  ['a Windows voice does not care about the engine', 'male', 'ready', 'failed', OWN_HINT],
  ['a working engine has nothing to say', 'Rose', 'ready', 'loaded', OWN_HINT],
  ['a missing pack offers the download first', 'Rose', 'missing', 'failed', `${OWN_HINT} Download the voice pack for more voices.`],
])('Voice you hear: %s', (_name, voice, pack, engine, hint) => {
  writeSetting('chatTtsVoice', voice);
  window.chickadee = { voicePackHost: 'packs.example.com' } satisfies BridgeStub as unknown as typeof window.chickadee;
  status.current = { pack: { state: pack }, engine };
  const { container } = render(<TtsTab />);
  expect(container.querySelector('[data-row="chatTtsVoice"] .hint')?.textContent).toBe(hint);
});

it('a build with no voice pack URL disables the pack row and drops the download suffix', () => {
  window.chickadee = { voicePackHost: '' } satisfies BridgeStub as unknown as typeof window.chickadee;
  status.current = { pack: { state: 'missing' }, engine: 'failed' };
  const { container } = render(<TtsTab />);
  expect(container.querySelector('[data-row="voicePack"] .hint')?.textContent).toBe('Not available in this build.');
  expect(container.querySelector('[data-row="chatTtsVoice"] .hint')?.textContent).toBe(OWN_HINT);
});
