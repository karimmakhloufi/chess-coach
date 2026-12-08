import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { formatScore, type MoveAnalysis, type PositionEval } from '../analysis';
import type { Score } from '../engine';
import { CLASSIFICATIONS } from '../classification';
import type { Ply } from '../game';
import { attacksOf, flip, lineSwing, loosePieces, other, playUci, VALUE, type Loose } from './chess';
import { moveName, numberLine } from './context';

// Answers to the quick buttons ("Explain this move", "What was better?") written by code
// from Stockfish's lines and the board: instant, free, and right by construction. In French,
// addressing the player as "tu", like the coach.

const LINE_PLIES = 12;
const SHOWN_PLIES = 6;
const GOOD = new Set(['best', 'excellent', 'good', 'great', 'brilliant', 'book']);

export type QuickInput = {
  move: Ply;
  analysis?: MoveAnalysis;
  before?: PositionEval;
  after?: PositionEval;
  playerColor: Color;
};

export function quickAnswers(o: QuickInput): { explain: string; better: string } | undefined {
  if (!o.analysis || !o.after) return undefined;
  const w = words(o.playerColor);
  return { explain: explain(o, w), better: better(o, w) };
}

type Words = ReturnType<typeof words>;

/** French piece names and whether they are feminine. */
const NOM: Record<PieceSymbol, { name: string; fem: boolean }> = {
  p: { name: 'pion', fem: false },
  n: { name: 'cavalier', fem: false },
  b: { name: 'fou', fem: false },
  r: { name: 'tour', fem: true },
  q: { name: 'dame', fem: true },
  k: { name: 'roi', fem: false },
};

/** Phrases from the coached player's point of view. */
function words(player: Color) {
  const who = (c: Color) => (c === player ? 'tu' : 'ton adversaire');
  /** "ton cavalier en c6" / "la tour adverse en a8" */
  const piece = (c: Color, type: PieceSymbol, sq: string) => {
    const { name, fem } = NOM[type];
    return c === player ? `${fem ? 'ta' : 'ton'} ${name} en ${sq}` : `${fem ? 'la' : 'le'} ${name} adverse en ${sq}`;
  };
  /** "tu gagnes un pion" / "ton adversaire gagne 3 points de matériel" */
  const ahead = (c: Color, n: number) =>
    `${c === player ? 'tu gagnes' : 'ton adversaire gagne'} ${n === 1 ? 'un pion' : `${n} points de matériel`}`;
  /** "de ton adversaire" / "pour toi" */
  const of = (c: Color) => (c === player ? 'pour toi' : 'de ton adversaire');
  return { who, piece, ahead, of };
}

const whiteView = (s: Score, toMove: Color) => (toMove === 'w' ? s : flip(s));
const agree = (type: PieceSymbol, word: string) => word + (NOM[type].fem ? 'e' : '');

function explain(o: QuickInput, w: Words): string {
  const { move, analysis: a, after } = o as Required<QuickInput>;
  const mover = move.color;
  const opp = other(mover);
  const moveText = new Chess(move.fenBefore).move(move.san);
  const out: string[] = [];

  let head = `**${moveName(move)}** (${mover === o.playerColor ? 'ton coup' : 'coup de ton adversaire'}) est classé **${CLASSIFICATIONS[a.classification].label.toLowerCase()}**`;
  if (!GOOD.has(a.classification) && a.winLoss >= 1) head += ` : il coûte ${Math.round(a.winLoss)} % de chances de gain`;
  out.push(`${head}. Évaluation après ce coup : ${formatScore(after.white)}.`);

  const reasons: string[] = [];
  const looseBefore = loosePieces(move.fenBefore).filter((p) => p.color === mover);
  const looseAfter = loosePieces(move.fenAfter).filter((p) => p.color === mover);
  const isLooseAfter = (sq: string) => looseAfter.some((p) => p.square === sq);

  if (GOOD.has(a.classification)) {
    if (a.classification === 'book') reasons.push("C'est un coup de théorie connu.");
    if (a.classification === 'brilliant') reasons.push('Il sacrifie du matériel, et pourtant Stockfish le classe parmi les meilleurs coups.');
    if (a.classification === 'great') reasons.push("C'était le seul bon coup : le choix suivant de Stockfish était bien moins bon.");
    if (moveText.captured) reasons.push(`Il prend ${w.piece(opp, moveText.captured, move.to)}.`);
    if (/[+#]$/.test(move.san)) reasons.push(move.san.endsWith('#') ? "C'est échec et mat." : 'Il donne échec.');
    for (const p of looseBefore) {
      if (!isLooseAfter(p.square) && p.square !== move.from) reasons.push(`Il pare la menace sur ${w.piece(mover, p.type, p.square)}.`);
    }
    if (looseBefore.some((p) => p.square === move.from) && !isLooseAfter(move.to)) {
      reasons.push(`Il met à l'abri ${w.piece(mover, moveText.piece, move.from)}.`);
    }
    reasons.push(...attackReasons(move.fenAfter, move.to as Square, w));
    if (a.classification !== 'best' && a.classification !== 'book' && a.bestSan) {
      reasons.push(`Stockfish préférait légèrement ${numberLine(move.fenBefore, [a.bestSan])} (${bestScore(o)}).`);
    }
  } else {
    if (after.white.mate !== undefined && (after.white.mate > 0) === (opp === 'w')) {
      const line = after.lines[0] ? playUci(move.fenAfter, after.lines[0].pv.slice(0, LINE_PLIES)) : undefined;
      reasons.push(`Il permet un mat en ${Math.abs(after.white.mate)}${line ? ` : ${numberLine(move.fenAfter, line.sans)}` : ''}.`);
    }
    for (const p of looseAfter) {
      const was = looseBefore.some((q) => q.square === p.square);
      reasons.push(
        was
          ? `Il ignore la menace sur ${w.piece(mover, p.type, p.square)} (${attackedBy(p, w)}).`
          : `Il laisse ${w.piece(mover, p.type, p.square)} ${p.defended ? agree(p.type, 'insuffisamment défendu') : 'sans défense'} (${attackedBy(p, w)}).`,
      );
    }
    const mates = after.white.mate !== undefined && (after.white.mate > 0) === (opp === 'w');
    if (after.lines[0] && !mates) {
      const line = playUci(move.fenAfter, after.lines[0].pv.slice(0, LINE_PLIES));
      let s = `La meilleure réponse ${w.of(opp)} est ${numberLine(move.fenAfter, line.sans.slice(0, SHOWN_PLIES))}`;
      const swing = lineSwing(line) * (opp === 'w' ? 1 : -1);
      if (swing > 0) s += `, et en ${plies(line.sans.length)} ${w.ahead(opp, swing)}`;
      reasons.push(`${s}.`);
    }
    if (a.classification === 'miss') {
      reasons.push(`Le coup précédent était une erreur ${opp === o.playerColor ? 'de ta part' : 'de ton adversaire'}, et ce coup ne l'a pas punie.`);
    }
    if (a.bestSan) reasons.push(`Mieux valait ${numberLine(move.fenBefore, [a.bestSan])} (${bestScore(o)}).`);
    if (reasons.length <= 1) reasons.unshift('Pas de tactique immédiate : la position se dégrade simplement au fil des coups suivants.');
  }

  return [out[0], ...reasons.map((r) => `- ${r}`)].join('\n');
}

function better(o: QuickInput, w: Words): string {
  const { move, analysis: a, before, after } = o as Required<QuickInput>;
  const mover = move.color;
  if (!before?.lines[0]) return `Stockfish n'a pas de variante pour la position avant ${moveName(move)}.`;
  const out: string[] = [];
  const [best, second] = before.lines.map((l) => ({
    line: playUci(move.fenBefore, l.pv.slice(0, LINE_PLIES)),
    score: whiteView(l.score, mover),
  }));

  if (a.classification === 'best' || a.playedUci === before.lines[0].pv[0]) {
    out.push(`**${moveName(move)}** était le premier choix de Stockfish (${formatScore(after.white)}) : il n'y avait rien de mieux.`);
    if (second) out.push(`- Le deuxième meilleur coup était ${numberLine(move.fenBefore, second.line.sans.slice(0, 1))} (${formatScore(second.score)}).`);
    return out.join('\n');
  }

  const bestSan = best.line.sans[0];
  out.push(
    `Le meilleur coup selon Stockfish était **${numberLine(move.fenBefore, [bestSan])}** (${formatScore(best.score)}), au lieu de ${moveName(move)} (${formatScore(after.white)}).`,
  );
  const m = new Chess(move.fenBefore).move(bestSan);
  const fenBest = playUci(move.fenBefore, before.lines[0].pv.slice(0, 1)).fen;
  const reasons: string[] = [];
  if (m.captured) reasons.push(`Il prend ${w.piece(other(mover), m.captured, m.to)}.`);
  if (/[+#]$/.test(m.san)) reasons.push(m.san.endsWith('#') ? "C'est échec et mat." : 'Il donne échec.');
  const looseBefore = loosePieces(move.fenBefore).filter((p) => p.color === mover);
  const looseBest = loosePieces(fenBest).filter((p) => p.color === mover);
  for (const p of looseBefore) {
    if (!looseBest.some((q) => q.square === p.square || (p.square === m.from && q.square === m.to))) {
      reasons.push(`Il pare la menace sur ${w.piece(mover, p.type, p.square)}.`);
    }
  }
  reasons.push(...attackReasons(fenBest, m.to, w));
  const swing = lineSwing(best.line) * (mover === 'w' ? 1 : -1);
  if (swing > 0) reasons.push(`En ${plies(best.line.sans.length)}, ${w.ahead(mover, swing)}.`);
  reasons.push(`La variante de Stockfish : ${numberLine(move.fenBefore, best.line.sans.slice(0, SHOWN_PLIES))}.`);
  if (second && second.line.sans[0] !== move.san) {
    reasons.push(`Bon aussi : ${numberLine(move.fenBefore, second.line.sans.slice(0, 1))} (${formatScore(second.score)}).`);
  }
  return [out[0], ...reasons.map((r) => `- ${r}`)].join('\n');
}

/** Threats the piece on `square` makes: undefended targets, or ones worth more than it. */
function attackReasons(fen: string, square: Square, w: Words): string[] {
  const piece = new Chess(fen).get(square);
  if (!piece) return [];
  return attacksOf(fen, square)
    .filter((t) => t.type !== 'k' && (!t.defended || VALUE[t.type] > VALUE[piece.type]))
    .map(
      (t) =>
        `Il attaque ${w.piece(t.color, t.type, t.square)}${t.defended ? ', qui vaut plus que la pièce qui attaque' : `, qui n'est pas ${agree(t.type, 'défendu')}`}.`,
    );
}

function attackedBy(p: Loose, w: Words): string {
  return `${agree(p.type, 'attaqué')} par ${p.attackers.map((a) => w.piece(other(p.color), a.type, a.square)).join(' et ')}`;
}

function bestScore(o: QuickInput): string {
  const l = o.before?.lines[0];
  return l ? formatScore(whiteView(l.score, o.move.color)) : '?';
}

const plies = (n: number) => (n === 1 ? '1 coup' : `${n} coups`);
