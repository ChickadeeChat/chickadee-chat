import { AlertTriangle, type LucideIcon } from 'lucide-react';

export function ArmLabel({
  armed,
  icon: Icon,
  size = 14,
  confirm,
  children,
}: {
  armed: boolean;
  icon?: LucideIcon;
  size?: number;
  confirm: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <>
      {armed ? <AlertTriangle size={size} /> : Icon && <Icon size={size} />}
      <span>{armed ? confirm : children}</span>
    </>
  );
}
