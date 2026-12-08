import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const SIDE: Record<Color, string> = { w: 'White', b: 'Black' };
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

export type Pin = { pinner: Square; pinned: Square; behind: Square; absolute: boolean };

const sq = (f: number, r: number) => (String.fromCharCode(97 + f) + (r + 1)) as Square;

/** Pins in the position: a long-range piece attacks an enemy piece with a more valuable one (or the king) behind it. */
export function findPins(fen: string): Pin[] {
  const chess = new Chess(fen);
  const out: Pin[] = [];
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || !'brq'.includes(p.type)) continue;
      const dirs = p.type === 'r' ? ROOK_DIRS : p.type === 'b' ? BISHOP_DIRS : [...ROOK_DIRS, ...BISHOP_DIRS];
      const f0 = p.square.charCodeAt(0) - 97;
      const r0 = Number(p.square[1]) - 1;
      for (const [df, dr] of dirs) {
        const hits: { square: Square; type: PieceSymbol; color: Color }[] = [];
        for (let f = f0 + df, r = r0 + dr; f >= 0 && f < 8 && r >= 0 && r < 8 && hits.length < 2; f += df, r += dr) {
          const t = chess.get(sq(f, r));
          if (t) hits.push({ square: sq(f, r), ...t });
        }
        const [first, second] = hits;
        if (!first || !second || first.color === p.color || second.color === p.color) continue;
        // Relative pins of pawns are mostly noise; keep them for pieces.
        if (second.type === 'k' || (first.type !== 'p' && VALUE[second.type] > VALUE[first.type])) {
          out.push({ pinner: p.square, pinned: first.square, behind: second.square, absolute: second.type === 'k' });
        }
      }
    }
  }
  return out;
}

/** "White bishop b5 pins Black knight c6 to the king e8" for each pin, or "none". */
export function describePins(fen: string): string {
  const chess = new Chess(fen);
  const name = (s: Square) => {
    const p = chess.get(s)!;
    return `${SIDE[p.color]} ${NAME[p.type]} ${s}`;
  };
  const pins = findPins(fen).map((p) => {
    const behind = chess.get(p.behind)!;
    return `${name(p.pinner)} pins ${name(p.pinned)} to the ${NAME[behind.type]} ${p.behind}${p.absolute ? '' : ' (relative pin)'}`;
  });
  return pins.length ? pins.join('; ') : 'none';
}
