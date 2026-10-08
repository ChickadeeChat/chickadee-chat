import type { CSSProperties } from 'react';
import { AlertTriangle, type LucideIcon } from 'lucide-react';
import { ARM_MS, useArmThenConfirm } from '../hooks/useArmThenConfirm';

type ConfirmButtonProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick' | 'onBlur' | 'style' | 'title'
> & {
  icon?: LucideIcon;
  iconSize?: number;
  confirmLabel: string;
  onConfirm: () => void;
  /** Idle tooltip; none while armed. */
  title?: string;
  /** Tooltip only while armed. */
  armedTitle?: string;
};

/** A button whose first click arms it (warning icon, `confirmLabel`) and whose second click confirms. */
export function ConfirmButton({
  icon: Icon,
  iconSize = 14,
  confirmLabel,
  onConfirm,
  title,
  armedTitle,
  children,
  ...rest
}: ConfirmButtonProps): React.JSX.Element {
  const { armed, press, disarm } = useArmThenConfirm();
  return (
    <button
      {...rest}
      title={armed ? armedTitle : title}
      onClick={() => press(onConfirm)}
      onBlur={disarm}
      data-armed={armed || undefined}
      style={armed ? ({ '--arm-ms': `${ARM_MS}ms` } as CSSProperties) : undefined}
    >
      {armed ? <AlertTriangle size={iconSize} /> : Icon && <Icon size={iconSize} />}
      <span>{armed ? confirmLabel : children}</span>
    </button>
  );
}
