import { Music, type LucideProps } from 'lucide-react';

/** Lucide has no MusicOff: Music plus the slash every lucide *-off icon draws. */
export function MusicOff(props: LucideProps): React.JSX.Element {
  return (
    <Music {...props}>
      <path d="m2 2 20 20" />
    </Music>
  );
}
