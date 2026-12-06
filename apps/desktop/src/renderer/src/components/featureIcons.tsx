import { createLucideIcon, MessageCircleText, Smile, type LucideIcon, type LucideProps } from 'lucide-react';

/** Horizontal, non-slanted beams: a slanted note aliases on subpixels at 18px. */
export const BeamedNote = createLucideIcon('beamed-note', [
  ['path', { d: 'M9 18V4h12v14', key: 'stem' }],
  ['path', { d: 'M9 8h12', key: 'beam' }],
  ['circle', { cx: '6', cy: '18', r: '3', key: 'head-l' }],
  ['circle', { cx: '18', cy: '18', r: '3', key: 'head-r' }],
]);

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

export const BeamedNoteOff = slashed(BeamedNote);
export const ChatOff = slashed(MessageCircleText);
export const SmileOff = slashed(Smile);

/** Filled bars, not lucide's stroked Signal: at 12px a stroke reads as hairlines beside the volume percent. */
export function SignalBars({ size = 12, weak = false }: { size?: number; weak?: boolean }): React.JSX.Element {
  return (
    <svg className={weak ? 'signal-bars--weak' : undefined} width={size} height={size} viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <rect x="1" y="7" width="2" height="4" rx="0.5" />
      <rect x="5" y="4" width="2" height="7" rx="0.5" />
      <rect x="9" y="1" width="2" height="10" rx="0.5" />
    </svg>
  );
}
