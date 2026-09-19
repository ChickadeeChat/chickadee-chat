import { useSyncExternalStore } from 'react';
import {
  readSoundboardLibrary,
  readSoundboardLibraryStatus,
  subscribeSoundboardLibrary,
  type SoundboardLibraryStatus,
  type SoundboardLibraryView,
} from '../lib/soundboardLibrary';

/** The user's own library, mirrored from main. A notice or the adding flag never re-renders a reader of this. */
export function useSoundboardLibrary(): SoundboardLibraryView {
  return useSyncExternalStore(subscribeSoundboardLibrary, readSoundboardLibrary);
}

/** The sounds manager's transient feedback, kept apart from the library for the same reason. */
export function useSoundboardLibraryStatus(): SoundboardLibraryStatus {
  return useSyncExternalStore(subscribeSoundboardLibrary, readSoundboardLibraryStatus);
}
