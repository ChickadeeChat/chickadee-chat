// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notify, type NotifyKind } from './notify';
import { writeSetting } from './settings';

const KINDS: NotifyKind[] = ['mention', 'whisper', 'transfer', 'presence', 'shared-folder'];
const SETTING = {
  mention: 'notifyMentions',
  whisper: 'notifyWhispers',
  transfer: 'notifyTransfers',
  presence: 'presenceNotifyEnabled',
  'shared-folder': 'notifySharedFolder',
} as const;

const shown = vi.fn();

beforeEach(() => {
  shown.mockClear();
  vi.stubGlobal(
    'Notification',
    class {
      constructor(title: string, opts?: { body?: string }) {
        shown(title, opts?.body);
      }
    },
  );
  writeSetting('status', 'online');
  for (const kind of KINDS) writeSetting(SETTING[kind], true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('notify', () => {
  it('shows a toast and reports that it did', () => {
    expect(notify('mention', 'Title', 'Body')).toBe(true);
    expect(shown).toHaveBeenCalledWith('Title', 'Body');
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

  it('reports a blocked Notification API as not shown instead of throwing', () => {
    vi.stubGlobal(
      'Notification',
      class {
        constructor() {
          throw new Error('blocked');
        }
      },
    );
    expect(notify('transfer', 't', 'b')).toBe(false);
  });
});
