import { useEffect, useRef } from 'react';
import { parseBindingId, type KeybindSettingKey } from '../lib/keybindConflicts';
import { collectKeyBindings, keyBindingsSignature, type KeyBindingSources } from '../lib/keyBindings';
import { isTextEntryTarget } from '../lib/soundboardPositions';

/** What a bindable action does; `start`/`stop` only for the actions with a Hold mode. */
export interface KeybindAction {
  toggle: () => void;
  start?: () => void;
  stop?: () => void;
}

export interface KeybindsArgs {
  sources: KeyBindingSources;
  actions: Record<KeybindSettingKey, KeybindAction>;
  /** Anything absent is toggle-only; only the three actions with a Hold mode differ. */
  holdModes: Partial<Record<KeybindSettingKey, 'hold' | 'toggle'>>;
  /** Fire the clip at a trigger position. */
  triggerPosition: (position: number) => void;
  /** Flip a soundboard group between active and inactive. */
  toggleGroup: (id: string) => void;
}

export interface Keybinds {
  /** The one dispatch. A MIDI pad enters here with `'midi'`. */
  dispatch: (id: string, edge: 'press' | 'release', source: 'key' | 'midi') => void;
}

/**
 * One registry: every binding resolved once and pushed to main as one list, and
 * every edge — a key from main, a pad from `useMidiTriggers` — dispatched here.
 *
 * Main reports a raw press and release and knows nothing about hold mode, which
 * is what lets both adapters share this: the hold/toggle rule is applied once,
 * here, the way main's own key handlers used to apply it to keys alone.
 */
export function useKeybinds({
  sources,
  actions,
  holdModes,
  triggerPosition,
  toggleGroup,
}: KeybindsArgs): Keybinds {
  // Cheap enough to rebuild per render; the push keys on the signature below.
  const bindings = collectKeyBindings(sources);
  const signature = keyBindingsSignature(bindings);

  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;

  const dispatchRef = useRef((id: string, edge: 'press' | 'release', source: 'key' | 'midi') => {
    const binding = parseBindingId(id);
    if (!binding) return;
    if (binding.kind !== 'action') {
      // Keyboard only: a bare-letter position must not fire while typing, while
      // a pad is not keyboard input and has nothing to collide with.
      if (edge !== 'press') return;
      if (source === 'key' && isTextEntryTarget(document.activeElement)) return;
      if (binding.kind === 'position') triggerPositionRef.current(binding.position);
      else toggleGroupRef.current(binding.id);
      return;
    }
    const action = actionsRef.current[binding.key];
    if (!action) return;
    const hold = holdModesRef.current[binding.key] === 'hold';
    if (edge === 'press') (hold && action.start ? action.start : action.toggle)();
    else if (hold && action.stop) action.stop();
  });

  // Live refs so the one subscription never re-attaches: it is registered once,
  // and every callback below changes identity on most renders.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const holdModesRef = useRef(holdModes);
  holdModesRef.current = holdModes;
  const triggerPositionRef = useRef(triggerPosition);
  triggerPositionRef.current = triggerPosition;
  const toggleGroupRef = useRef(toggleGroup);
  toggleGroupRef.current = toggleGroup;

  useEffect(() => {
    void window.chickadee?.keybinds.set(bindingsRef.current);
  }, [signature]);

  useEffect(() => {
    return window.chickadee?.keybinds.onEdge(({ id, edge }) => dispatchRef.current(id, edge, 'key'));
  }, []);

  return { dispatch: (id, edge, source) => dispatchRef.current(id, edge, source) };
}
