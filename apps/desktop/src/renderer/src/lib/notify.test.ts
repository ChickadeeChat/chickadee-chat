// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notify, type NotifyKind } from './notify';
import { writeSetting } from './settings';

const KINDS: NotifyKind[] = ['mention', 'whisper', 'transfer', 'presence', 'shared-folder', 'muted-talk'];
const SETTING = {
  mention: 'notifyMentions',
  whisper: 'notifyWhispers',
  transfer: 'notifyTransfers',
  presence: 'presenceNotifyEnabled',
  'shared-folder': 'notifySharedFolder',
  'muted-talk': 'notifyMutedTalk',
} as const;

const shown = vi.fn();

beforeEach(() => {
  shown.mockClear();
  window.chickadee = { ...window.chickadee, notifications: { show: shown } } satisfies BridgeStub as unknown as typeof window.chickadee;
  writeSetting('status', 'online');
  for (const kind of KINDS) writeSetting(SETTING[kind], true);
});

describe('notify', () => {
  it('shows a toast and reports that it did', () => {
    expect(notify('mention', 'Title', 'Body')).toBe(true);
    expect(shown).toHaveBeenCalledWith({ title: 'Title', body: 'Body' });
  });

  it('passes a toast its buttons under the id a press comes back on', () => {
    notify('transfer', 't', 'b', { id: 'x1', actions: ['Save', 'Decline'], silent: true });
    expect(shown).toHaveBeenCalledWith({ title: 't', body: 'b', id: 'x1', actions: ['Save', 'Decline'], silent: true });
  });

  it('gates each kind on its OWN setting and nothing else', () => {
    for (const kind of KINDS) {
      writeSetting(SETTING[kind], false);
      expect(notify(kind, 't', 'b'), `${kind} with its switch off`).toBe(false);
      for (const other of KINDS) {
        if (other === kind) continue;
        expect(notify(other, 't', 'b'), `${other} while ${kind} is off`).toBe(true);
      }
      writeSetting(SETTING[kind], true);
    }
  });

  it('is silent for every kind under Do Not Disturb', () => {
    writeSetting('status', 'dnd');
    for (const kind of KINDS) expect(notify(kind, 't', 'b'), kind).toBe(false);
    expect(shown).not.toHaveBeenCalled();
  });

  it('silences nothing while idle', () => {
    writeSetting('status', 'away');
    for (const kind of KINDS) expect(notify(kind, 't', 'b'), kind).toBe(true);
  });

  it('reports a missing bridge as not shown instead of throwing', () => {
    window.chickadee = { ...window.chickadee, notifications: undefined } satisfies BridgeStub as unknown as typeof window.chickadee;
    expect(notify('transfer', 't', 'b')).toBe(false);
  });
});
