import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import type { Score } from '../engine';

// Small chess helpers shared by the engine facts (for Claude) and the code-written answers.

export const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const LETTER: Record<PieceSymbol, string> = { p: 'P', n: 'N', b: 'B', r: 'R', q: 'Q', k: 'K' };
export const SIDE: Record<Color, string> = { w: 'White', b: 'Black' };
export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

export type Line = { sans: string[]; fen: string; captures: Record<Color, PieceSymbol[]> };

/** Plays UCI moves from `fen` (stopping at the first illegal one). */
export function playUci(fen: string, uci: string[]): Line {
  const chess = new Chess(fen);
  const sans: string[] = [];
  const captures: Line['captures'] = { w: [], b: [] };
  for (const u of uci) {
    try {
      const m = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      sans.push(m.san);
      if (m.captured) captures[m.color].push(m.captured);
    } catch {
      break;
    }
  }
  return { sans, fen: chess.fen(), captures };
}

/** Material won along a line: positive when White comes out ahead. */
export function lineSwing(line: Line): number {
  const net = (c: Color) => line.captures[c].reduce((sum, t) => sum + VALUE[t], 0);
  return net('w') - net('b');
}

export function material(fen: string): number {
  let diff = 0;
  for (const row of new Chess(fen).board()) for (const sq of row) if (sq) diff += (sq.color === 'w' ? 1 : -1) * VALUE[sq.type];
  return diff;
}

export type Loose = { color: Color; type: PieceSymbol; square: Square; attackers: { type: PieceSymbol; square: Square }[]; defended: boolean };

/** Pieces that can be taken for free or by a cheaper piece (a simple static check). */
export function loosePieces(fen: string): Loose[] {
  const chess = new Chess(fen);
  const out: Loose[] = [];
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      const attackers = chess.attackers(sq.square, other(sq.color));
      if (!attackers.length) continue;
      const defended = chess.attackers(sq.square, sq.color).length > 0;
      const cheapest = Math.min(...attackers.map((a) => VALUE[chess.get(a)!.type] || 100));
      if (defended && cheapest >= VALUE[sq.type]) continue;
      out.push({ color: sq.color, type: sq.type, square: sq.square, attackers: attackers.map((a) => ({ type: chess.get(a)!.type, square: a })), defended });
    }
  }
  return out;
}

export type Target = { color: Color; type: PieceSymbol; square: Square; defended: boolean };

/** The enemy pieces the piece on `square` attacks. */
export function attacksOf(fen: string, square: Square): Target[] {
  const chess = new Chess(fen);
  const piece = chess.get(square);
  if (!piece) return [];
  const out: Target[] = [];
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.color === piece.color) continue;
      if (!chess.attackers(sq.square, piece.color).includes(square)) continue;
      out.push({ color: sq.color, type: sq.type, square: sq.square, defended: chess.attackers(sq.square, sq.color).length > 0 });
    }
  }
  return out;
}

export function flip(s: Score): Score {
  return s.mate !== undefined ? { mate: -s.mate } : { cp: -(s.cp ?? 0) };
}
