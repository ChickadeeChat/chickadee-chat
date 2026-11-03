import type { KeyBinding } from '../../../ipc/channels';
import { KEYBIND_SETTING_KEYS, type KeybindSettingKey, groupId, parseBindingId, positionId } from './keybindConflicts';
import { resolveGroupKeyBindings, resolveKeyBindings } from './soundboardPositions';

/**
 * The keyboard half of one binding registry, over the same id space
 * `midiBindings.ts` resolves notes into. Main matches accelerators and nothing
 * else, so this is where every key a binding could answer to is decided: which
 * feature owns it, whether the soundboard fires it while another app is
 * focused, and which of two positions sharing a key is the one that lives.
 */

/**
 * What a switched-off feature stops answering, on BOTH input paths and in the
 * conflict warnings. A key, a pad and a warning have to agree about what is
 * bound, or turning chat off leaves a pad that still opens a panel the user
 * cannot see.
 *
 * `ttsStopKey` is deliberately NOT here: it cancels whatever is speaking, and
 * presence announcements still read aloud with chat off.
 */
const FEATURE_KEYBINDS: Record<'chat' | 'soundboard', readonly KeybindSettingKey[]> = {
  chat: ['chatPanelKey', 'ttsToggleKey', 'speakForMeKey'],
  soundboard: ['soundboardPanelKey', 'soundboardStopKey', 'soundboardMuteKey'],
};

/** Actions that sit with the soundboard's own keys, so `soundboardGlobal` decides whether they fire while another app is focused. */
const SOUNDBOARD_SCOPED: readonly KeybindSettingKey[] = ['soundboardStopKey', 'soundboardMuteKey'];

export interface FeatureGates {
  chatEnabled: boolean;
  soundboardEnabled: boolean;
  soundboardCustomEnabled: boolean;
}

/** Whether the gates leave a binding live: the dispatches bind, the warnings name and Settings leaves enabled only these. */
export function isBindingLive(id: string, { chatEnabled, soundboardEnabled, soundboardCustomEnabled }: FeatureGates): boolean {
  const binding = parseBindingId(id);
  if (!binding) return false;
  if (binding.kind !== 'action') return soundboardEnabled && soundboardCustomEnabled;
  if (!chatEnabled && FEATURE_KEYBINDS.chat.includes(binding.key)) return false;
  return soundboardEnabled || !FEATURE_KEYBINDS.soundboard.includes(binding.key);
}

export interface KeyBindingSources extends FeatureGates {
  /** The action accelerators; '' is unbound. */
  keys: Record<KeybindSettingKey, string>;
  /** Index-aligned position accelerators; '' unbound. */
  positionKeys: readonly string[];
  /** Group id -> accelerator; '' unbound. */
  groupKeys: Record<string, string>;
  /** Group display order, which decides the winner of a duplicate key. */
  groups?: readonly { id: string }[];
  /** Whether the soundboard's own bindings (SOUNDBOARD_SCOPED included) fire while another app is focused. */
  soundboardGlobal: boolean;
}

/**
 * Actions first, then groups, then positions: the order `resolveNoteBindings`
 * claims notes in. It decides nothing here, since main fires every binding a key
 * matches, but one order across both adapters is one less thing to reconcile.
 */
export function collectKeyBindings({
  keys,
  positionKeys,
  groupKeys,
  groups,
  soundboardGlobal,
  ...gates
}: KeyBindingSources): KeyBinding[] {
  const out: KeyBinding[] = [];
  for (const id of KEYBIND_SETTING_KEYS) {
    const key = keys[id];
    if (key) out.push({ id, key, global: SOUNDBOARD_SCOPED.includes(id) ? soundboardGlobal : true });
  }
  for (const binding of resolveGroupKeyBindings(groupKeys, groups)) {
    out.push({ id: groupId(binding.id), key: binding.key, global: soundboardGlobal });
  }
  for (const binding of resolveKeyBindings(positionKeys)) {
    out.push({ id: positionId(binding.position), key: binding.key, global: soundboardGlobal });
  }
  return out.filter((binding) => isBindingLive(binding.id, gates));
}

/** What the push keys on, never the array identity: `advertisedManifestKey`'s rule. */
export function keyBindingsSignature(bindings: readonly KeyBinding[]): string {
  return bindings.map((b) => `${b.id}:${b.key}:${b.global ? 'g' : 'f'}`).join('|');
}
