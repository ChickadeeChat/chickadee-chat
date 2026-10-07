import { Music, Smile, type LucideIcon, type LucideProps } from 'lucide-react';

/** Lucide lacks these *-off icons: the base icon plus the slash every lucide *-off icon draws. */
function slashed(Icon: LucideIcon) {
  return function Slashed(props: LucideProps): React.JSX.Element {
    return (
      <Icon {...props}>
        <path d="m2 2 20 20" />
      </Icon>
    );
  };
}

export const MusicOff = slashed(Music);
export const SmileOff = slashed(Smile);
