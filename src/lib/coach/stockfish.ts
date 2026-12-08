import { Chess } from 'chess.js';
import { evaluatePosition, EXPLORE_SEARCH, uciLineToSan } from '../analysis';
import { getExploreEngine } from '../engine';
import { describeLines, numberLine } from './context';
import type { Reference } from './verify';

export type StockfishCheck = {
  start: 'before_move' | 'current';
  /** Moves in SAN from the start position (may be empty). */
  moves: string[];
};

/**
 * Plays the moves from `fen` and lets Stockfish evaluate the result: text for Claude, and
 * the lines/evaluations it produced (which answers may then quote).
 */
export async function runCheck(
  fen: string,
  moves: string[],
  signal?: AbortSignal,
): Promise<{ text: string; ref: Reference }> {
  const chess = new Chess(fen);
  const played: string[] = [];
  for (const san of moves) {
    try {
      played.push(chess.move(san.replace(/^\d+\.+\s*/, '')).san);
    } catch {
      const legal = chess.moves();
      return {
        text: `Illegal move "${san}"${played.length ? ` after ${numberLine(fen, played)}` : ''}. Legal moves there: ${legal.join(', ')}.`,
        ref: { lines: [], evals: [] },
      };
    }
  }
  const end = chess.fen();
  const ev = await evaluatePosition(getExploreEngine(), end, EXPLORE_SEARCH, signal);
  const whiteToMove = chess.turn() === 'w';
  const ref: Reference = { lines: [{ fen, sans: played }], evals: [ev.white] };
  for (const line of ev.lines.slice(0, 2)) {
    ref.lines.push({ fen, sans: [...played, ...uciLineToSan(end, line.pv.slice(0, 12))] });
    ref.evals.push(whiteToMove ? line.score : line.score.mate !== undefined ? { mate: -line.score.mate } : { cp: -(line.score.cp ?? 0) });
  }
  const head = played.length ? `After ${numberLine(fen, played)}:` : 'In this position:';
  return { text: `${head}\n${describeLines(end, ev)}`, ref };
}

/** Short label shown in the chat while/after a check runs. */
export function checkLabel(fen: string, check: StockfishCheck): string {
  if (!check.moves.length) return 'la position';
  try {
    const chess = new Chess(fen);
    const sans = check.moves.map((m) => chess.move(m.replace(/^\d+\.+\s*/, '')).san);
    return numberLine(fen, sans);
  } catch {
    return check.moves.join(' ');
  }
}
