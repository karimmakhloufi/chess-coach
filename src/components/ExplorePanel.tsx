import { formatScore, uciLineToSan } from '../lib/analysis';
import type { Ply } from '../lib/game';
import type { Explorer } from '../lib/useExplorer';
import { ClassBadge } from './ClassBadge';

type Props = {
  explorer: Explorer;
  /** The game move the variation branches from (undefined = start position). */
  basePly?: Ply;
};

/** Your own moves, branching off the game: the line so far and Stockfish's best reply. */
export function ExplorePanel({ explorer, basePly }: Props) {
  const { plies, moves, index, evals, fens } = explorer;
  const here = evals[index];
  const sideToMove = fens[index]?.split(' ')[1] === 'w' ? 'White' : 'Black';
  const reply = here?.lines[0] ? uciLineToSan(fens[index], here.lines[0].pv.slice(0, 1))[0] : undefined;

  return (
    <div className="explore">
      <div className="explore-head">
        <strong>Your variation</strong>
        <button className="btn btn-small" onClick={explorer.exit} title="Back to the game (Esc)">
          Back to game
        </button>
      </div>
      <p className="explore-from muted">
        Branching off after{' '}
        {basePly ? `${basePly.moveNumber}${basePly.color === 'w' ? '.' : '...'} ${basePly.san}` : 'the start'}.
        These moves aren't from the game.
      </p>

      <div className="explore-line">
        <button
          className={`explore-move ${index === 0 ? 'move-on' : ''}`}
          onClick={() => explorer.go(0)}
          title="Position before your first move"
        >
          ⌂
        </button>
        {plies.map((p, i) => {
          const m = moves[i];
          const num = p.color === 'w' ? `${p.moveNumber}.` : i === 0 ? `${p.moveNumber}...` : '';
          return (
            <button
              key={i}
              className={`explore-move ${index === i + 1 ? 'move-on' : ''}`}
              onClick={() => explorer.go(i + 1)}
            >
              {num && <span className="muted">{num}</span>}
              {p.san}
              {m ? <ClassBadge value={m.classification} size={14} /> : <span className="spinner" />}
            </button>
          );
        })}
      </div>

      <p className="explore-reply">
        {here?.terminal === 'checkmate' ? (
          <>Checkmate.</>
        ) : here?.terminal === 'draw' ? (
          <>Draw.</>
        ) : reply ? (
          <>
            Best for {sideToMove} here: <strong>{reply}</strong>{' '}
            <span className="muted">({formatScore(here!.white)})</span>
            <span className="arrow-key" title="Shown as a blue arrow on the board" />
          </>
        ) : (
          <span className="muted">Stockfish is thinking…</span>
        )}
      </p>
    </div>
  );
}
