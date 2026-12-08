import type { GameAnalysis } from '../lib/analysis';
import { CLASSIFICATIONS, CLASSIFICATION_ORDER } from '../lib/classification';
import type { ChessComGame } from '../lib/chesscom';
import type { Ply } from '../lib/game';
import { ClassBadge } from './ClassBadge';

type Props = {
  game: ChessComGame;
  analysis: GameAnalysis;
  plies: Ply[];
};

/** Accuracy per player and how many moves fell into each rating. */
export function Summary({ game, analysis, plies }: Props) {
  const counts = { w: {} as Record<string, number>, b: {} as Record<string, number> };
  analysis.moves.forEach((m, i) => {
    if (!m) return;
    const side = plies[i].color;
    counts[side][m.classification] = (counts[side][m.classification] ?? 0) + 1;
  });

  const fmt = (a?: number) => (a === undefined ? '–' : a.toFixed(1));

  return (
    <table className="summary">
      <thead>
        <tr>
          <th />
          <th>{game.white.username}</th>
          <th>{game.black.username}</th>
        </tr>
      </thead>
      <tbody>
        <tr className="summary-acc">
          <td>Précision</td>
          <td>{fmt(analysis.accuracy.white)}</td>
          <td>{fmt(analysis.accuracy.black)}</td>
        </tr>
        {CLASSIFICATION_ORDER.map((c) => (
          <tr key={c}>
            <td>
              <span className="summary-label">
                <ClassBadge value={c} size={16} /> {CLASSIFICATIONS[c].label}
              </span>
            </td>
            <td>{counts.w[c] ?? 0}</td>
            <td>{counts.b[c] ?? 0}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
