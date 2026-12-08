import { Chess } from 'chess.js';
import type { Board } from './answer';
import { checkLabel, runCheck } from './stockfish';
import { emptyReference, isKnownLine, mergeReferences, type Reference } from './verify';

// Moves the player names in a question ("why not Nxe5?", "what about Qh5 g6 Qxe5?") are
// checked with Stockfish before Claude is asked, so it doesn't spend a round asking.

const MAX_PRECHECKS = 2;
const SAN = /^(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?)[+#]?$/;
/** A lone square after these words is a square, not a move ("the pawn on e5", "le pion en e5"). */
const NOT_A_MOVE =
  /^(on|at|from|to|of|the|square|pawn|knight|bishop|rook|queen|king|towards|into|en|sur|de|du|vers|depuis|dans|case|pion|cavalier|fou|tour|dame|reine|roi|le|la)$/i;

/** Runs of moves in the question, e.g. ["Nxe5"], ["Qh5", "g6", "Qxe5"]. */
export function questionLines(question: string): string[][] {
  const lines: string[][] = [];
  let run: string[] = [];
  let prev = '';
  for (const raw of question.split(/[\s,;:?!()"“”«»]+/)) {
    const word = raw.replace(/^\d+\.+/, '').replace(/[.!?]+$/, '');
    if (word && SAN.test(word) && !(run.length === 0 && /^[a-h][1-8]$/.test(word) && NOT_A_MOVE.test(prev))) {
      run.push(word);
    } else if (word || !/^\d+\.+$/.test(raw)) {
      if (run.length) lines.push(run);
      run = [];
    }
    if (word) prev = word;
  }
  if (run.length) lines.push(run);
  return lines;
}

function legalFrom(fen: string, sans: string[]): string[] | null {
  const chess = new Chess(fen);
  try {
    return sans.map((s) => chess.move(s).san);
  } catch {
    return null;
  }
}

export async function precheck(
  question: string,
  board: Board,
  signal: AbortSignal,
  onStatus: (s: string | null) => void,
): Promise<{ note: string; ref: Reference }> {
  const results: string[] = [];
  let ref = emptyReference();
  for (const line of questionLines(question)) {
    if (results.length >= MAX_PRECHECKS) break;
    // Alternatives to the selected move first, then moves from the position on the board.
    const starts = [board.fenBefore, board.fen].filter((f): f is string => !!f);
    for (const fen of starts) {
      const sans = legalFrom(fen, line);
      if (!sans) continue;
      if (isKnownLine(board.ref, fen, sans)) break; // already in the facts
      onStatus(`Stockfish vérifie ${checkLabel(fen, { start: 'current', moves: sans })}…`);
      const check = await runCheck(fen, sans, signal);
      results.push(check.text);
      ref = mergeReferences(ref, check.ref);
      break;
    }
  }
  onStatus(null);
  return {
    note: results.length ? `\nStockfish checks the app already ran for moves in the question:\n${results.join('\n')}` : '',
    ref,
  };
}
