import { formatScore, type PositionEval } from '../lib/analysis';

type Props = {
  evaluation?: PositionEval;
  orientation: 'white' | 'black';
};

/** Vertical bar beside the board: White's share grows from White's side of the board. */
export function EvalBar({ evaluation, orientation }: Props) {
  const whiteWin = evaluation?.whiteWin ?? 50;
  const whiteAhead = whiteWin >= 50;
  const label = evaluation ? formatScore(evaluation.white).replace(/^[+-]/, '') : '';

  return (
    <div
      className={`eval-bar ${orientation === 'black' ? 'eval-bar-flipped' : ''}`}
      role="img"
      aria-label={evaluation ? `Évaluation ${formatScore(evaluation.white)}` : 'Évaluation en attente'}
    >
      <div className="eval-bar-white" style={{ height: `${whiteWin}%` }} />
      {evaluation && (
        <span className={`eval-bar-label ${whiteAhead ? 'on-white' : 'on-black'}`}>{label}</span>
      )}
    </div>
  );
}
