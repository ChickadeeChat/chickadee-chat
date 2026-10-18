import type { LucideIcon, LucideProps } from 'lucide-react';
import { MessageCircleText, Smile } from 'lucide-react';
import type { RoomFeature } from '@chickadee/shared';
import { BeamedNote, BeamedNoteOff, ChatOff, SmileOff } from '../components/featureIcons';

/** How every room-feature switch names itself: the room's settings, the create dialog, the room menu and the sidebar row. */
export const ROOM_FEATURE_INFO: Record<RoomFeature, { label: string; icon: LucideIcon; offIcon: React.ComponentType<LucideProps>; on: string; off: string }> = {
  soundboard: { label: 'Soundboard', icon: BeamedNote, offIcon: BeamedNoteOff, on: 'Everyone inside can play sounds.', off: 'Nobody inside can play sounds, the Space Owner included.' },
  chat: { label: 'Chat', icon: MessageCircleText, offIcon: ChatOff, on: 'Everyone inside can send messages.', off: 'Nobody inside can send messages, the Space Owner included.' },
  reactions: { label: 'Reactions', icon: Smile, offIcon: SmileOff, on: 'Everyone inside can send reactions.', off: 'Nobody inside can send reactions, the Space Owner included.' },
};
