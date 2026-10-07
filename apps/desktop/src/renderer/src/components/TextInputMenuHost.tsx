import { useEffect, useRef, useState } from 'react';
import { contextMenuAnchor } from './ContextMenu';
import {
  TextInputContextMenu,
  type TextEditAction,
  type TextInputMenuTarget,
} from './TextInputContextMenu';

const TEXT_FIELD =
  'textarea, input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email], input[type=password], input[type=number], input[type=tel]';

interface Opened {
  el: HTMLInputElement | HTMLTextAreaElement;
  start: number | null;
  end: number | null;
}

/** One document-level host: every text field gets Cut / Copy / Paste unless its own handler claims the event. */
export function TextInputMenuHost(): React.JSX.Element | null {
  const [menu, setMenu] = useState<TextInputMenuTarget | null>(null);
  const openedRef = useRef<Opened | null>(null);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent): void => {
      const el = e.target;
      if (e.defaultPrevented) return;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
      if (!el.matches(TEXT_FIELD) || el.disabled) return;
      e.preventDefault();
      const start = el.selectionStart;
      const end = el.selectionEnd;
      openedRef.current = { el, start, end };
      // type=number exposes null selection, so its Cut/Copy stay enabled.
      const hasSelection = start === null || end === null ? true : start !== end;
      const secret = el.type === 'password';
      setMenu({
        ...contextMenuAnchor({ clientX: e.clientX, clientY: e.clientY, currentTarget: el }),
        canCut: hasSelection && !el.readOnly && !secret,
        canCopy: hasSelection && !secret,
        canPaste: !el.readOnly,
      });
    };
    document.addEventListener('contextmenu', onContextMenu);
    return () => document.removeEventListener('contextmenu', onContextMenu);
  }, []);

  // Main acts on the focused element, and the menu took focus to its root.
  const close = (): void => {
    setMenu(null);
    const opened = openedRef.current;
    if (!opened) return;
    opened.el.focus();
    if (opened.start !== null && opened.end !== null) opened.el.setSelectionRange(opened.start, opened.end);
  };

  if (!menu) return null;
  return (
    <TextInputContextMenu
      menu={menu}
      // The menu closes (refocusing the field) before it acts.
      onAction={(action: TextEditAction) => void window.chickadee?.edit?.(action)}
      onClose={close}
    />
  );
}
