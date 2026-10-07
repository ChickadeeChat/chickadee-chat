import type { LucideIcon } from 'lucide-react';
import { MessageSquare, Music, Smile } from 'lucide-react';
import type { RoomFeature } from '@chickadee/shared';

/** How every room-feature switch names itself: the room's settings, the create dialog and the room menu. */
export const ROOM_FEATURE_INFO: Record<RoomFeature, { label: string; icon: LucideIcon; on: string; off: string }> = {
  soundboard: { label: 'Soundboard', icon: Music, on: 'Everyone inside can play sounds.', off: 'Nobody inside can play sounds, the Space Owner included.' },
  chat: { label: 'Chat', icon: MessageSquare, on: 'Everyone inside can send messages.', off: 'Nobody inside can send messages, the Space Owner included.' },
  reactions: { label: 'Reactions', icon: Smile, on: 'Everyone inside can send reactions.', off: 'Nobody inside can send reactions, the Space Owner included.' },
};
