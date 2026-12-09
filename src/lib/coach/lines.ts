import { Chess } from 'chess.js';
import { findRuns } from './verify';

// Move sequences in the coach's answers, made clickable: each move links to the
// position after it, reached from a game position.

/** A line to show on the board: `sans` played from the game position after ply `baseIndex`, up to move `upTo` (1-based). */
export type LineTarget = { baseIndex: number; sans: string[]; upTo: number };

/** A position the answer's lines may start from: the game position `baseIndex` plus `prefix` moves. */
export type LineRoot = { fen: string; baseIndex: number; prefix: string[] };

export type MoveLink = { start: number; end: number; target: LineTarget };

/** "r1bq... w KQkq - 0 4" -> 0-based ply index of the side to move. */
function plyOf(fen: string): number {
  const [, turn, , , , full] = fen.split(' ');
  return (Number(full) - 1) * 2 + (turn === 'b' ? 1 : 0);
}

/** The moves of `sans` playable from `fen`, in chess.js's own spelling, and the positions they reach. */
function playable(fen: string, sans: string[]): { sans: string[]; fens: string[] } {
  const chess = new Chess(fen);
  const out = { sans: [] as string[], fens: [] as string[] };
  for (const san of sans) {
    try {
      out.sans.push(chess.move(san).san);
      out.fens.push(chess.fen());
    } catch {
      break;
    }
  }
  return out;
}

/**
 * Every move of every numbered line in `text`, with the line it belongs to. A line starts
 * from the position it continues (an earlier line of the answer ending right there), else a
 * game or variation position (`roots`) at its move number, else a position an earlier line
 * passes through. Moves that can't be played from any of them aren't linked.
 */
export function findMoveLinks(text: string, roots: LineRoot[]): MoveLink[] {
  const links: MoveLink[] = [];
  let continued: LineRoot[] = []; // where the previous line ended
  const passed: LineRoot[] = []; // positions earlier lines went through, latest first
  for (const run of findRuns(text)) {
    const candidates = [...continued, ...roots, ...passed].filter((r) => plyOf(r.fen) === run.ply);
    let best: { root: LineRoot; sans: string[]; fens: string[] } | null = null;
    for (const root of candidates) {
      const p = playable(root.fen, run.sans);
      if (!best || p.sans.length > best.sans.length) best = { root, ...p };
      if (p.sans.length === run.sans.length) break;
    }
    continued = [];
    if (!best?.sans.length) continue;
    const { root, sans, fens } = best;
    const full = [...root.prefix, ...sans];
    sans.forEach((_, i) => {
      const [start, end] = run.spans[i];
      links.push({ start, end, target: { baseIndex: root.baseIndex, sans: full, upTo: root.prefix.length + i + 1 } });
    });
    const reached = fens.map((fen, i) => ({ fen, baseIndex: root.baseIndex, prefix: full.slice(0, root.prefix.length + i + 1) }));
    continued = reached.slice(-1);
    passed.unshift(...reached.reverse());
  }
  return links;
}
