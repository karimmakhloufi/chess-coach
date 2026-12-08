import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { formatScore, type PositionEval } from '../analysis';
import { attacksOf, flip, LETTER, lineSwing, loosePieces, material, NAME, other, playUci, SIDE, type Line, type Loose } from './chess';
import { numberLine } from './context';
import { describePins } from './pins';
import type { Reference } from './verify';

// Chess facts the app works out from Stockfish's output and the board, so Claude
// doesn't need extra calls (or guesses) to know them. Free: it all runs in the browser.
// Kept compact (piece letters, only what changed) to save tokens.

/** Moves of Stockfish's line used to measure material; the first SHOWN_PLIES are shown. */
const LINE_PLIES = 12;
const SHOWN_PLIES = 6;

/**
 * Facts about one move (landing on `to`): what it allowed, what was better, what's left
 * hanging. Also returns the lines and evaluations, for the fact check.
 */
export function moveFacts(
  fenBefore: string,
  fenAfter: string,
  before: PositionEval | undefined,
  after: PositionEval | undefined,
): { text: string; ref: Reference } {
  const out: string[] = [];
  const ref: Reference = { lines: [], evals: [] };
  const mover = fenBefore.split(' ')[1] as Color;

  // Spelled out: models misread FEN strings (phantom doubled pawns, wrong squares).
  out.push(`Pieces before the move: ${pieceList(fenBefore)}`);
  out.push(`Pieces after the move: ${pieceList(fenAfter)}`);
  out.push(`Material (P1 N3 B3 R5 Q9): before ${materialText(fenBefore)}, after ${materialText(fenAfter)}.`);

  const inCheck = new Chess(fenBefore).inCheck();
  const threatened = loosePieces(fenBefore).filter((p) => p.color === mover);
  out.push(
    `Threats ${SIDE[mover]} faced before the move: ${[inCheck && 'in check', ...threatened.map(looseText)].filter(Boolean).join('; ') || 'none'}.`,
  );

  if (after?.lines[0]) {
    const line = playUci(fenAfter, after.lines[0].pv.slice(0, LINE_PLIES));
    ref.lines.push({ fen: fenAfter, sans: line.sans });
    ref.evals.push(after.white);
    out.push(`Opponent's best reply: ${numberLine(fenAfter, line.sans.slice(0, SHOWN_PLIES))} (${formatScore(after.white)})${captureText(line)}.`);
  } else if (after?.terminal) {
    out.push(after.terminal === 'checkmate' ? 'The move delivers checkmate.' : 'The game is drawn after this move.');
  }

  if (before?.lines.length) {
    before.lines.slice(0, 2).forEach((l, i) => {
      const line = playUci(fenBefore, l.pv.slice(0, LINE_PLIES));
      const score = mover === 'w' ? l.score : flip(l.score);
      ref.lines.push({ fen: fenBefore, sans: line.sans });
      ref.evals.push(score);
      out.push(`${i === 0 ? 'Best' : 'Second-best'} instead: ${numberLine(fenBefore, line.sans.slice(0, SHOWN_PLIES))} (${formatScore(score)})${captureText(line)}.`);
    });
  }

  // Which piece each move takes from where: "Nge5+" vs "Nce5+" is easy to misread.
  const played = moveBetween(fenBefore, fenAfter);
  const bestUci = before?.lines[0]?.pv[0];
  const bestMove = bestUci ? new Chess(fenBefore).move({ from: bestUci.slice(0, 2), to: bestUci.slice(2, 4), promotion: bestUci[4] }) : undefined;
  if (played && bestMove && played.san !== bestMove.san) {
    const same = played.piece === bestMove.piece && played.to === bestMove.to;
    out.push(
      `The move ${played.san} takes the ${NAME[played.piece]} from ${played.from} to ${played.to}; the best move ${bestMove.san} takes the ${NAME[bestMove.piece]} from ${bestMove.from} to ${bestMove.to}` +
        (same ? `, so the ${NAME[played.piece]} on ${played.from} stays where it is.` : '.'),
    );
  }
  // After a check, where the king can go, and why it can't go elsewhere.
  const escapesAfter = kingEscapes(fenAfter);
  const escapesBest = bestMove ? kingEscapes(bestMove.after) : null;
  if (escapesAfter) out.push(`The move gives check: ${escapeText(fenAfter, escapesAfter)}.`);
  if (escapesBest && bestMove) {
    const lost = escapesAfter ? escapesAfter.filter((s) => !escapesBest.includes(s)) : [];
    const why = lost.map((s) => `${s} is covered by ${coverers(bestMove.after, s)}`);
    out.push(`The best move ${bestMove.san} gives check: ${escapeText(bestMove.after, escapesBest)}${why.length ? ` (${why.join('; ')})` : ''}.`);
  }

  // Who attacks and defends what, so claims about piece activity stay accurate.
  const mapAfter = attackMap(fenAfter);
  const changed = attackMap(fenBefore).filter((l) => !mapAfter.includes(l));
  out.push(`Attacks/defences after the move:\n${mapAfter.map((l) => `  ${l}`).join('\n') || '  none'}`);
  out.push(`Before the move, these lines differed:\n${changed.map((l) => `  ${l}`).join('\n') || '  none'}`);
  out.push(`Pins before: ${describePins(fenBefore)}. Pins after: ${describePins(fenAfter)}.`);

  const best = before?.lines[0]?.pv[0];
  if (best && fenAfter !== playUci(fenBefore, [best]).fen) {
    const sq = best.slice(2, 4) as Square;
    out.push(`After the best move, the piece on ${sq} attacks: ${targetsText(playUci(fenBefore, [best]).fen, sq)}.`);
  }
  const reply = after?.lines[0]?.pv[0];
  if (reply) {
    const sq = reply.slice(2, 4) as Square;
    out.push(`After the opponent's best reply, the piece on ${sq} attacks: ${targetsText(playUci(fenAfter, [reply]).fen, sq)}.`);
  }
  const loose = loosePieces(fenAfter);
  out.push(`Attacked and not safely defended after the move: ${loose.map(looseText).join('; ') || 'none'}.`);
  return { text: out.map((l) => `- ${l}`).join('\n'), ref };
}

/** The legal move from `fenBefore` that leads to `fenAfter`. */
function moveBetween(fenBefore: string, fenAfter: string) {
  const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ');
  return new Chess(fenBefore).moves({ verbose: true }).find((m) => key(m.after) === key(fenAfter));
}

/** If the side to move is in check: the squares its king can go to. Otherwise null. */
function kingEscapes(fen: string): Square[] | null {
  const chess = new Chess(fen);
  if (!chess.inCheck()) return null;
  return [...new Set(chess.moves({ verbose: true }).filter((m) => m.piece === 'k').map((m) => m.to))].sort();
}

/** "White's king on f3 can go to e3, f4 (other replies: block or capture the checking piece)". */
function escapeText(fen: string, escapes: Square[]): string {
  const chess = new Chess(fen);
  const side = chess.turn();
  const king = chess.findPiece({ type: 'k', color: side })[0];
  const others = chess.moves({ verbose: true }).filter((m) => m.piece !== 'k').map((m) => m.san);
  const where = escapes.length ? `can go only to ${escapes.join(', ')}` : 'cannot move';
  return `${SIDE[side]}'s king on ${king} ${where}${others.length ? `; other replies: ${others.join(', ')}` : ''}`;
}

/** The checking side's pieces that cover `square` next to the king, seen through the king itself. */
function coverers(fen: string, square: Square): string {
  const chess = new Chess(fen);
  const side = chess.turn();
  const king = chess.findPiece({ type: 'k', color: side })[0];
  chess.remove(king); // a rook or queen behind the king also covers the square it would step to
  const by = chess.attackers(square, other(side));
  const occupant = chess.get(square);
  const list = by.map((s) => `${SIDE[other(side)]} ${LETTER[chess.get(s)!.type]}${s}`);
  if (occupant && occupant.color === side) list.push(`its own ${NAME[occupant.type]}`);
  return list.join(', ') || 'nothing';
}

/** One line per piece: "White Nf3: attacks Pe5, Qd8; defends Bd2". */
function attackMap(fen: string): string[] {
  const chess = new Chess(fen);
  const lines: string[] = [];
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const attacks: string[] = [];
      const defends: string[] = [];
      for (const row2 of chess.board()) {
        for (const t of row2) {
          if (!t || t.square === sq.square) continue;
          if (!chess.attackers(t.square, sq.color).includes(sq.square)) continue;
          (t.color === sq.color ? defends : attacks).push(`${LETTER[t.type]}${t.square}`);
        }
      }
      if (!attacks.length && !defends.length) continue;
      const parts = [attacks.length && `attacks ${attacks.join(', ')}`, defends.length && `defends ${defends.join(', ')}`];
      lines.push(`${SIDE[sq.color]} ${LETTER[sq.type]}${sq.square}: ${parts.filter(Boolean).join('; ')}`);
    }
  }
  return lines;
}

function targetsText(fen: string, square: Square): string {
  const t = attacksOf(fen, square);
  return t.length ? t.map((x) => `${SIDE[x.color]} ${LETTER[x.type]}${x.square}${x.defended ? '' : ' (undefended)'}`).join(', ') : 'no enemy pieces';
}

export function looseText(p: Loose): string {
  return `${SIDE[p.color]} ${NAME[p.type]} ${p.square} (attacked by ${p.attackers.map((a) => `${LETTER[a.type]}${a.square}`).join(', ')}${p.defended ? '' : ', undefended'})`;
}

function materialText(fen: string): string {
  const d = material(fen);
  return d === 0 ? 'equal' : `${d > 0 ? 'White' : 'Black'} +${Math.abs(d)}`;
}

/** "; over the next 12 moves White takes N, Black takes P: White +2" */
function captureText(line: Line): string {
  if (!line.captures.w.length && !line.captures.b.length) return `; no captures in the next ${line.sans.length} move${line.sans.length === 1 ? '' : 's'}`;
  const took = (c: Color) => line.captures[c].map((t) => LETTER[t]).join(' ') || 'nothing';
  const swing = lineSwing(line);
  return `; over the next ${line.sans.length} move${line.sans.length === 1 ? '' : 's'} White takes ${took('w')}, Black takes ${took('b')}: ${swing === 0 ? 'even' : `${swing > 0 ? 'White' : 'Black'} +${Math.abs(swing)}`}`;
}

/** "White: Kg1 Qd1 Ra1 Re1, pawns a2 b2. Black: ..." */
function pieceList(fen: string): string {
  const order: PieceSymbol[] = ['k', 'q', 'r', 'b', 'n'];
  const squares: Record<Color, Record<PieceSymbol, string[]>> = {
    w: { k: [], q: [], r: [], b: [], n: [], p: [] },
    b: { k: [], q: [], r: [], b: [], n: [], p: [] },
  };
  for (const row of new Chess(fen).board()) for (const sq of row) if (sq) squares[sq.color][sq.type].push(sq.square);
  const side = (c: Color) => {
    const pieces = order.flatMap((t) => squares[c][t].sort().map((s) => `${LETTER[t]}${s}`)).join(' ');
    const pawns = squares[c].p.sort().join(' ');
    return pawns ? `${pieces}, pawns ${pawns}` : pieces;
  };
  return `White: ${side('w')}. Black: ${side('b')}.`;
}
