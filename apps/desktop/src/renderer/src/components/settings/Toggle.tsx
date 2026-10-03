export function Toggle({
  on,
  onClick,
  mixed = false,
  disabled,
  title,
  label,
}: {
  on: boolean;
  onClick: () => void;
  /** Some but not all of what the switch governs is on; `on` is ignored. */
  mixed?: boolean;
  disabled?: boolean;
  title?: string;
  label?: string;
}): React.JSX.Element {
  return (
    <button
      className={`switch${mixed ? ' switch--mixed' : on ? ' switch--on' : ''}`}
      onClick={onClick}
      role="switch"
      aria-checked={mixed ? 'mixed' : on}
      aria-label={label}
      disabled={disabled}
      title={title}
    >
      <span className="switch__knob" />
    </button>
  );
}
