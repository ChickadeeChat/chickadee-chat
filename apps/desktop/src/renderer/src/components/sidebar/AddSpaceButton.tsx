import { Plus } from 'lucide-react';
import { openModal } from '../../lib/modals';

/** The one way into Space setup, so every entry point carries the same label and look. */
export function AddSpaceButton({ className, onPick }: { className?: string; onPick?: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      className={`seg-btn space-manage-action-btn space-manage-action-btn--labeled space-add-btn${className ? ` ${className}` : ''}`}
      onClick={() => {
        openModal({ kind: 'spaceSetup', action: 'create' });
        onPick?.();
      }}
      title="Add Space"
      aria-label="Add Space"
    >
      <Plus size={16} />
      <span>Add Space</span>
    </button>
  );
}
