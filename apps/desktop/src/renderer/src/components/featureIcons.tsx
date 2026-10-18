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
