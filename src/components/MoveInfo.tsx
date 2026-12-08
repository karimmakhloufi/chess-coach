import { formatScore, type GameAnalysis } from '../lib/analysis';
import { CLASSIFICATIONS } from '../lib/classification';
import type { Ply } from '../lib/game';
import { ClassBadge } from './ClassBadge';

type Props = {
  analysis: GameAnalysis;
  plies: Ply[];
  index: number;
  /** False while waiting for the user to pick an analysis mode. */
  analyzing: boolean;
  /** Text for the position before the first move (index 0). */
  startText?: string;
};

/** What happened on the selected move: rating, evaluation, and the engine's preferred line. */
export function MoveInfo({ analysis, plies, index, analyzing, startText }: Props) {
  if (index === 0) {
    return (
      <div className="move-info muted">
        {startText ?? 'Position de départ. Parcours les coups pour voir leur classement, ou fais glisser (ou clique sur) une pièce pour essayer ton propre coup.'}
      </div>
    );
  }
  const ply = plies[index - 1];
  const move = analysis.moves[index - 1];
  const evalAfter = analysis.evals[index];
  const name = `${ply.moveNumber}${ply.color === 'w' ? '.' : '...'} ${ply.san}`;

  if (!move || !evalAfter) {
    return <div className="move-info muted">{name}: {analyzing ? 'analyse en cours…' : 'pas encore analysé.'}</div>;
  }

  const c = CLASSIFICATIONS[move.classification];
  const showBest =
    move.classification !== 'best' && move.classification !== 'book' && move.bestSan;

  return (
    <div className="move-info">
      <div className="move-info-head">
        <ClassBadge value={move.classification} size={22} />
        <span>
          <strong>{ply.san}</strong> :{' '}
          <strong style={{ color: c.color }}>{c.label}</strong>
        </span>
        <span className="move-info-eval">{formatScore(evalAfter.white)}</span>
      </div>
      <p className="move-info-desc muted">{c.description}</p>
      {showBest && (
        <p className="move-info-best">
          Le meilleur coup était <strong>{move.bestSan}</strong>
          {move.winLoss >= 1 && (
            <span className="muted"> · tu as perdu {Math.round(move.winLoss)} % de chances de gain</span>
          )}
        </p>
      )}
      {move.bestLineSan.length > 1 && (
        <p className="move-info-line muted">
          Variante du moteur : {formatLine(ply, move.bestLineSan)}
        </p>
      )}
    </div>
  );
}

/** ["Nf3","Nc6","Bb5"] starting from the mover's turn -> "12. Nf3 Nc6 13. Bb5" */
function formatLine(ply: Ply, sans: string[]): string {
  let n = ply.moveNumber;
  let white = ply.color === 'w';
  const parts: string[] = [];
  sans.forEach((san, i) => {
    if (white) parts.push(`${n}.`);
    else if (i === 0) parts.push(`${n}...`);
    parts.push(san);
    if (!white) n++;
    white = !white;
  });
  return parts.join(' ');
}
