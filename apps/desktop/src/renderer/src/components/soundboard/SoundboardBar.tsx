import { Square, Volume2, VolumeX } from 'lucide-react';
import { defaultSettings } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
import { writeSettings } from '../../lib/settings';
import { playCue } from '../../lib/sfx';
import { SettingsSlider } from '../SettingsSlider';

interface SoundboardBarProps {
  onStop: () => void;
  /** Why Stop is refused right now (its tooltip), or null. */
  stopRefusal: string | null;
}

/** Its own component so a slider drag re-renders the bar, never the panel's tiles. */
export function SoundboardBar({ onStop, stopRefusal }: SoundboardBarProps): React.JSX.Element {
  const [volume, setVolume] = useSetting('soundboardVolume');
  const [muted, setMuted] = useSetting('soundboardMuted');
  const [stopKey] = useSetting('soundboardStopKey');
  const [muteKey] = useSetting('soundboardMuteKey');
  const showMuted = muted || volume === 0;
  const muteTitle = `${showMuted ? 'Unmute' : 'Mute'} soundboard${muteKey ? ` (${muteKey})` : ''}`;
  const stopTitle = `Stop all sounds for everyone${stopKey ? ` (${stopKey})` : ''}`;

  return (
    <div className="soundboard-bar">
      <button
        type="button"
        className={`emoji-trigger-btn soundboard-bar__mute${showMuted ? ' ctrl-btn--muted' : ''}`}
        // At volume 0 unmuting means sound again, so it restores the default volume too.
        onClick={() => {
          if (volume === 0) writeSettings({ soundboardVolume: defaultSettings().soundboardVolume, soundboardMuted: false });
          else setMuted(!muted);
          playCue('mute-other');
        }}
        aria-pressed={showMuted}
        title={muteTitle}
        aria-label={muteTitle}
      >
        {showMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
      <div className="soundboard-bar__volume" title={`Soundboard volume: ${Math.round(volume * 100)}%`}>
        <SettingsSlider
          ariaLabel="Soundboard volume"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(v) => {
            setVolume(v);
            if (muted) setMuted(false);
          }}
        />
      </div>
      <span className="soundboard-bar__divider" aria-hidden="true" />
      <button
        type="button"
        className="emoji-trigger-btn soundboard-bar__stop"
        onClick={onStop}
        disabled={stopRefusal !== null}
        title={stopRefusal ?? stopTitle}
        aria-label={stopTitle}
      >
        <Square size={14} />
      </button>
    </div>
  );
}
