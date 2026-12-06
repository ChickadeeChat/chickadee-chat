import { useState } from 'react';
import { clampGameName, exeName, MAX_PLAYING_GAMES, MAX_PLAYING_LEN, type PlayingGame } from '@chickadee/shared';
import type { Program } from '../../../../ipc/channels';
import { useDraft } from '../../hooks/useDraft';
import { useSetting } from '../../hooks/useSetting';
import { usePlaying } from '../../lib/playing';
import { mayName } from '../../lib/playingLogic';
import { readSetting, writeSetting } from '../../lib/settings';
import { SettingsCard } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

const isAdded = (games: readonly PlayingGame[], path: string): boolean => games.some((g) => exeName(g.path) === exeName(path));

function addGame(program: Program): void {
  const games = readSetting('playingGames');
  if (games.length < MAX_PLAYING_GAMES && !isAdded(games, program.path)) {
    writeSetting('playingGames', [...games, { path: program.path, name: clampGameName(program.name) }]);
  }
}

function GameRow({ game }: { game: PlayingGame }): React.JSX.Element {
  const name = useDraft(game.name, (text) => {
    const clean = clampGameName(text);
    if (clean) writeSetting('playingGames', readSetting('playingGames').map((g) => (g.path === game.path ? { ...g, name: clean } : g)));
  });
  return (
    <div className="mod-row">
      <input className="input mod-row__select" aria-label="Game name" title={game.path} maxLength={MAX_PLAYING_LEN} {...name.inputProps} />
      <button className="seg-btn" onClick={() => writeSetting('playingGames', readSetting('playingGames').filter((g) => g.path !== game.path))}>
        Remove
      </button>
    </div>
  );
}

export function PlayingCard(): React.JSX.Element {
  const [on] = useSetting('playingStatus');
  const [games] = useSetting('playingGames');
  const [notGames, setNotGames] = useSetting('notGames');
  const detected = usePlaying((s) => s.detected);
  const [windows, setWindows] = useState<Program[] | null>(null);
  const full = games.length >= MAX_PLAYING_GAMES;

  async function listWindows(): Promise<void> {
    const sources = (await window.chickadee?.getScreenSources().catch(() => [])) ?? [];
    const programs = await Promise.all(
      sources.filter((s) => s.id.startsWith('window:')).map((s) => window.chickadee?.playing.windowProgram(s.id).catch(() => null)),
    );
    const byPath = new Map(programs.flatMap((p) => (p && mayName(p, notGames) ? [[p.path, p] as const] : [])));
    setWindows([...byPath.values()]);
  }

  const offered = windows?.filter((p) => !isAdded(games, p.path));

  return (
    <SettingsCard id="section-playing" wide>
      <ToggleRow row={ROWS.playingStatus} />
      <ToggleRow row={ROWS.playingAddedGames} nested disabled={!on} />
      <ToggleRow row={ROWS.playingSharedWindow} nested disabled={!on} />
      <ToggleRow row={ROWS.playingAutoDetect} nested disabled={!on} />
      {detected && !isAdded(games, detected.path) && (
        <SettingsRow label={`Found ${detected.name}`} hint="It filled its screen, so it shows as Playing." nested>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            <button className="seg-btn" disabled={full} onClick={() => addGame(detected)}>
              Add to my games
            </button>
            <button className="seg-btn" onClick={() => setNotGames([...notGames, exeName(detected.path)])}>
              Not a game
            </button>
          </div>
        </SettingsRow>
      )}

      <SettingsRow row={ROWS.playingGames}>
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          <button className="seg-btn" disabled={full && !windows} onClick={() => (windows ? setWindows(null) : void listWindows())}>
            {windows ? 'Done' : 'Add an open window'}
          </button>
          <button
            className="seg-btn"
            disabled={full}
            onClick={() => void window.chickadee?.playing.pickProgram().then((program) => program && addGame(program))}
          >
            Browse…
          </button>
        </div>
      </SettingsRow>
      {offered && (
        <div className="scroll-host settings-card__list">
          <div>
            {offered.length === 0 && <div className="hint">No other open windows.</div>}
            {offered.map((p) => (
              <div key={p.path} className="mod-row">
                <span className="mod-row__label" title={p.path}>
                  {p.name}
                </span>
                <button className="seg-btn" disabled={full} onClick={() => addGame(p)}>
                  Add
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {games.length > 0 && (
        <div className="scroll-host settings-card__list">
          <div>
            {games.map((g) => (
              <GameRow key={g.path} game={g} />
            ))}
          </div>
        </div>
      )}

      {notGames.length > 0 && (
        <>
          <SettingsRow row={ROWS.notGames} />
          <div className="scroll-host settings-card__list">
            <div>
              {notGames.map((exe) => (
                <div key={exe} className="mod-row">
                  <span className="mod-row__label">{exe}</span>
                  <button className="seg-btn" onClick={() => setNotGames(notGames.filter((n) => n !== exe))}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </SettingsCard>
  );
}
