import { initialOf } from '../lib/initialOf';
import { contrastInk } from '../lib/userColors';

interface AvatarProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'color'> {
  name: string;
  color: string;
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  /** Img alt; decorative (empty) unless the face is the only label. */
  alt?: string;
  /** An opaque overlay in `children` replaces the face: under it the clip's antialiased fringe would leak the image. */
  covered?: boolean;
}

/** A person's face: their image, else their initial on their colour in the ink that reads on it. */
export function Avatar({
  name,
  color,
  avatarUrl,
  size,
  alt = '',
  covered = false,
  className,
  style,
  children,
  ...rest
}: AvatarProps): React.JSX.Element {
  const filled = !avatarUrl && !covered;
  return (
    <div
      {...rest}
      className={`avatar${size ? ` avatar--${size}` : ''}${className ? ` ${className}` : ''}`}
      style={filled ? { background: color, color: contrastInk(color), ...style } : style}
    >
      {covered ? null : avatarUrl ? <img src={avatarUrl} alt={alt} /> : initialOf(name)}
      {children}
    </div>
  );
}
