import type { LucideIcon, LucideProps } from 'lucide-react';
import { MessageCircleText, Smile } from 'lucide-react';
import type { RoomFeature } from '@chickadee/shared';
import { BeamedNote, BeamedNoteOff, ChatOff, SmileOff } from '../components/featureIcons';
import { useCurrentRoom } from '../hooks/useCurrentRoom';
import { useSetting } from '../hooks/useSetting';

/** Whether the room we are in has `feature` off for everyone; false in the lobby. */
export function useRoomFeatureOff(feature: RoomFeature): boolean {
  const roomId = useCurrentRoom();
  const [spaceId] = useSetting('activeSpaceId');
  const [off] = useSetting(
    'spaces',
    (spaces) => roomId !== null && !!spaces.find((s) => s.id === spaceId)?.rooms.find((r) => r.id === roomId)?.featuresOff?.includes(feature),
  );
  return off;
}

/** How every room-feature switch names itself: the room's settings, the create dialog, the room menu and the sidebar row. */
export const ROOM_FEATURE_INFO: Record<RoomFeature, { label: string; icon: LucideIcon; offIcon: React.ComponentType<LucideProps>; on: string; off: string }> = {
  soundboard: { label: 'Soundboard', icon: BeamedNote, offIcon: BeamedNoteOff, on: 'Everyone inside can play sounds.', off: 'Nobody inside can play sounds, the Space Owner included.' },
  chat: { label: 'Chat', icon: MessageCircleText, offIcon: ChatOff, on: 'Everyone inside can send messages.', off: 'Nobody inside can send messages, the Space Owner included.' },
  reactions: { label: 'Reactions', icon: Smile, offIcon: SmileOff, on: 'Everyone inside can send reactions.', off: 'Nobody inside can send reactions, the Space Owner included.' },
};
