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
  const sideToMove = fens[index]?.split(' ')[1] === 'w' ? 'les Blancs' : 'les Noirs';
  const reply = here?.lines[0] ? uciLineToSan(fens[index], here.lines[0].pv.slice(0, 1))[0] : undefined;

  return (
    <div className="explore">
      <div className="explore-head">
        <strong>Ta variante</strong>
        <button className="btn btn-small" onClick={explorer.exit} title="Retour à la partie (Échap)">
          Retour à la partie
        </button>
      </div>
      <p className="explore-from muted">
        Variante après{' '}
        {basePly ? `${basePly.moveNumber}${basePly.color === 'w' ? '.' : '...'} ${basePly.san}` : 'la position de départ'}.
        Ces coups ne viennent pas de la partie.
      </p>

      <div className="explore-line">
        <button
          className={`explore-move ${index === 0 ? 'move-on' : ''}`}
          onClick={() => explorer.go(0)}
          title="Position avant ton premier coup"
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
          <>Échec et mat.</>
        ) : here?.terminal === 'draw' ? (
          <>Nulle.</>
        ) : reply ? (
          <>
            Meilleur coup pour {sideToMove} ici : <strong>{reply}</strong>{' '}
            <span className="muted">({formatScore(here!.white)})</span>
            <span className="arrow-key" title="Affiché par une flèche bleue sur l'échiquier" />
          </>
        ) : (
          <span className="muted">Stockfish réfléchit…</span>
        )}
      </p>
    </div>
  );
}
