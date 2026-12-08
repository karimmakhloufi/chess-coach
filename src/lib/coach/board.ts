import type { MoveAnalysis, PositionEval } from '../analysis';
import type { Ply } from '../game';
import type { Board } from './answer';
import { describeBoard } from './context';
import { quickAnswers } from './explain';
import { moveFacts } from './facts';
import { mergeReferences, positionKey, type Reference } from './verify';

/** Plies either side of the move whose game evaluations an answer may quote. */
const EVAL_WINDOW = 6;

/**
 * What Claude is told about the board for a question: the selected move, its rating and
 * the engine facts. `plies`/`evals`/`moves` are the game's, or the variation's.
 */
export function boardFor(o: {
  fen: string;
  plies: Ply[];
  index: number;
  evals: (PositionEval | undefined)[];
  moves: (MoveAnalysis | undefined)[];
  playerColor: 'w' | 'b';
  variation?: { from?: Ply; line: Ply[] };
  /** The game's moves, when the board shows a variation (so the fact check knows them). */
  game?: { fen: string; sans: string[] };
  /** Include the engine facts (on by default; off only to measure their effect). */
  facts?: boolean;
}): Board {
  const move = o.plies[o.index - 1];
  const fenBefore = move?.fenBefore;
  const facts = move
    ? moveFacts(move.fenBefore, move.fenAfter, o.evals[o.index - 1], o.evals[o.index])
    : undefined;

  // Everything an answer may quote: the moves played, Stockfish's lines and evaluations.
  const played: Reference = {
    lines: [
      ...(o.plies.length ? [{ fen: o.plies[0].fenBefore, sans: o.plies.map((p) => p.san), game: true }] : []),
      ...(o.game ? [{ ...o.game, game: true }] : []),
    ],
    // Board claims ("knight on c6", "f3 attacks e5") must hold near the move, not anywhere in the game.
    positions: [
      o.fen,
      ...o.plies
        .slice(Math.max(0, o.index - EVAL_WINDOW), o.index + EVAL_WINDOW)
        .flatMap((p) => [p.fenBefore, p.fenAfter]),
    ],
    // Only evaluations near the move: an answer quoting one from elsewhere in the game is wrong.
    evals: o.evals
      .slice(Math.max(0, o.index - EVAL_WINDOW), o.index + EVAL_WINDOW + 1)
      .filter((e): e is PositionEval => e !== undefined)
      .map((e) => e.white),
    // Each game position's own evaluation, to check "after 27. gxf3 (+5.4)".
    positionEvals: Object.fromEntries(
      o.plies.flatMap((p, i) => {
        const e = o.evals[i + 1];
        return e ? [[positionKey(p.fenAfter), e.white]] : [];
      }),
    ),
  };
  return {
    fen: o.fen,
    fenBefore,
    quick: move
      ? quickAnswers({ move, analysis: o.moves[o.index - 1], before: o.evals[o.index - 1], after: o.evals[o.index], playerColor: o.playerColor })
      : undefined,
    ref: mergeReferences(played, facts?.ref ?? { lines: [], evals: [] }),
    note: describeBoard({
      fen: o.fen,
      move,
      fenBefore,
      playerColor: o.playerColor,
      analysis: o.moves[o.index - 1],
      evalAfter: o.evals[o.index],
      facts: o.facts === false ? undefined : facts?.text,
      variation: o.variation,
    }),
  };
}
