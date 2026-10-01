// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';

const sfx = vi.hoisted(() => ({ state: { slots: ['chat'], busy: null as string | null, error: null }, calls: [] as string[] }));
vi.mock('../../hooks/useCustomSfx', () => ({ useCustomSfx: () => sfx.state }));
vi.mock('../../lib/customSfx', () => ({
  chooseCustomSfx: (s: string) => sfx.calls.push(`choose:${s}`),
  resetCustomSfx: (s: string) => sfx.calls.push(`reset:${s}`),
  previewCustomSfx: (s: string) => sfx.calls.push(`preview:${s}`),
}));

import { SfxCueRow } from './SfxCueRow';
import { ROWS } from './settingsRows';

beforeEach(() => {
  sfx.calls = [];
  sfx.state.busy = null;
  writeSettings({ sfxEnabled: true, sfxChatEnabled: true, sfxDeafenEnabled: true });
});
afterEach(cleanup);

const label = ROWS.sfxChatEnabled.label;

describe('SfxCueRow', () => {
  it("toggles its own cue and acts on its own slot's sound", () => {
    render(<SfxCueRow row={ROWS.sfxChatEnabled} />);
    fireEvent.click(screen.getByRole('switch'));
    expect(readSetting('sfxChatEnabled')).toBe(false);
    expect(readSetting('sfxDeafenEnabled')).toBe(true);

    fireEvent.click(screen.getByLabelText(`Choose a custom sound for ${label}`));
    fireEvent.click(screen.getByLabelText(`Preview the custom sound for ${label}`));
    fireEvent.click(screen.getByLabelText(`Reset ${label} to the default sound`));
    expect(sfx.calls).toEqual(['choose:chat', 'preview:chat', 'reset:chat']);
  });

  it('offers preview and reset only once its own slot has a custom sound', () => {
    render(<SfxCueRow row={ROWS.sfxDeafenEnabled} />);
    expect(screen.queryByLabelText(/^Preview/)).toBeNull();
  });

  it('holds Choose while its own pick is in flight, and greys out with the master switch', () => {
    sfx.state.busy = 'chat';
    const { unmount } = render(<SfxCueRow row={ROWS.sfxChatEnabled} />);
    expect((screen.getByLabelText(`Choose a custom sound for ${label}`) as HTMLButtonElement).disabled).toBe(true);
    unmount();
    const other = render(<SfxCueRow row={ROWS.sfxDeafenEnabled} />);
    expect((screen.getByLabelText(`Choose a custom sound for ${ROWS.sfxDeafenEnabled.label}`) as HTMLButtonElement).disabled).toBe(false);
    other.unmount();

    sfx.state.busy = null;
    writeSettings({ sfxEnabled: false });
    render(<SfxCueRow row={ROWS.sfxChatEnabled} />);
    expect((screen.getByLabelText(`Preview the custom sound for ${label}`) as HTMLButtonElement).disabled).toBe(true);
  });
});
