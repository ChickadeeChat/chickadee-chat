import { ClipboardPaste, Copy, Scissors } from 'lucide-react';
import { ContextMenu } from '../ContextMenu';

export interface ChatInputMenuTarget {
  x: number;
  y: number;
  hasSelection: boolean;
}

interface ChatInputContextMenuProps {
  menu: ChatInputMenuTarget;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onClose: () => void;
}

/** Right-click context menu for the chat message input box (Cut / Copy / Paste). */
export function ChatInputContextMenu({
  menu,
  onCut,
  onCopy,
  onPaste,
  onClose,
}: ChatInputContextMenuProps): React.JSX.Element {
  const isMac =
    window.chickadee?.platform === 'darwin' ||
    (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform));
  const mod = isMac ? '⌘' : 'Ctrl+';

  return (
    <ContextMenu x={menu.x} y={menu.y} onClose={onClose}>
      <>
        <button
          className="menu-item"
          disabled={!menu.hasSelection}
          onClick={() => {
            onCut();
            onClose();
          }}
        >
          <Scissors size={14} />
          <span>Cut</span>
          <span className="menu-item__shortcut">{mod}X</span>
        </button>
        <button
          className="menu-item"
          disabled={!menu.hasSelection}
          onClick={() => {
            onCopy();
            onClose();
          }}
        >
          <Copy size={14} />
          <span>Copy</span>
          <span className="menu-item__shortcut">{mod}C</span>
        </button>
        <button
          className="menu-item"
          onClick={() => {
            onPaste();
            onClose();
          }}
        >
          <ClipboardPaste size={14} />
          <span>Paste</span>
          <span className="menu-item__shortcut">{mod}V</span>
        </button>
      </>
    </ContextMenu>
  );
}
