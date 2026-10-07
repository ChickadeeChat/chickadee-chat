import { ClipboardPaste, Copy, Scissors } from 'lucide-react';
import { ContextMenu } from './ContextMenu';

export type TextEditAction = 'cut' | 'copy' | 'paste';

export interface TextInputMenuTarget {
  x: number;
  y: number;
  canCut: boolean;
  canCopy: boolean;
  canPaste: boolean;
}

interface TextInputContextMenuProps {
  menu: TextInputMenuTarget;
  onAction: (action: TextEditAction) => void;
  onClose: () => void;
}

/** Right-click context menu for any text field (Cut / Copy / Paste). */
export function TextInputContextMenu({ menu, onAction, onClose }: TextInputContextMenuProps): React.JSX.Element {
  const isMac =
    window.chickadee?.platform === 'darwin' ||
    (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform));
  const mod = isMac ? '⌘' : 'Ctrl+';

  return (
    <ContextMenu x={menu.x} y={menu.y} onClose={onClose} nested>
      <>
        <button
          className="menu-item"
          disabled={!menu.canCut}
          onClick={() => {
            onClose();
            onAction('cut');
          }}
        >
          <Scissors size={14} />
          <span>Cut</span>
          <span className="menu-item__shortcut">{mod}X</span>
        </button>
        <button
          className="menu-item"
          disabled={!menu.canCopy}
          onClick={() => {
            onClose();
            onAction('copy');
          }}
        >
          <Copy size={14} />
          <span>Copy</span>
          <span className="menu-item__shortcut">{mod}C</span>
        </button>
        <button
          className="menu-item"
          disabled={!menu.canPaste}
          onClick={() => {
            onClose();
            onAction('paste');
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
