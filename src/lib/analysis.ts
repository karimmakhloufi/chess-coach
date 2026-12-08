import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import type { Engine, EngineLine, Score, SearchOptions } from './engine';
import type { ParsedGame, Ply } from './game';

// ---------- Types ----------

export type Classification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export type PositionEval = {
  /** Engine lines from the side-to-move's point of view (best first). Empty for terminal positions. */
  lines: EngineLine[];
  /** Win chance for White, 0–100. */
  whiteWin: number;
  /** Display score from White's point of view: centipawns or mate. */
  white: Score;
  terminal?: 'checkmate' | 'draw';
};

export type MoveAnalysis = {
  ply: number;
  classification: Classification;
  /** Win chance (mover's point of view) lost by this move vs. the engine's best move. */
  winLoss: number;
  /** Mover's win chance before and after the move. */
  winBefore: number;
  winAfter: number;
  accuracy: number;
  playedUci: string;
  bestUci?: string;
  bestSan?: string;
  /** Engine's best line from the position before the move, in SAN. */
  bestLineSan: string[];
};

export type GameAnalysis = {
  evals: (PositionEval | undefined)[];
  moves: (MoveAnalysis | undefined)[];
  accuracy: { white?: number; black?: number };
  bookPlies: number;
};

// ---------- Settings ----------

export type AnalysisMode = 'quick' | 'deep';

/**
 * Both modes use the same engine; they differ in thinking time per position.
 * Time, not depth, is the limit: with the multi-threaded engine, extra threads make the
 * search wider and stronger but barely reach a given depth sooner (measured: depth 20 took
 * ~7 s on a middlegame position with 1, 4, 8 or 12 threads). Depth 30 only stops trivial
 * positions early. Deep: ~3M nodes per position, more than a single-threaded depth-20 search.
 */
export const MODES: Record<AnalysisMode, { label: string; depth: number; movetime: number; multiPv: number }> = {
  quick: { label: 'Express', depth: 30, movetime: 300, multiPv: 2 },
  deep: { label: 'Approfondie', depth: 30, movetime: 2000, multiPv: 2 },
};

/** Trying your own moves: 1 s per position, fast enough to feel interactive. */
export const EXPLORE_SEARCH: SearchOptions = { depth: 30, movetime: 1000, multiPv: 2 };

/** One-time engine start-up (loading the ~100 MB network), for time estimates. */
export const ENGINE_LOAD_MS = 6000;

// ---------- Win chance ----------

/** Lichess formula: centipawns -> win chance (0–100) for the side the score belongs to. */
export function winChance(score: Score): number {
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, score.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Lichess per-move accuracy from win-chance loss. */
function moveAccuracy(winLoss: number): number {
  const acc = 103.1668 * Math.exp(-0.04354 * winLoss) - 3.1669;
  return Math.max(0, Math.min(100, acc));
}

function flip(score: Score): Score {
  return score.mate !== undefined ? { mate: -score.mate } : { cp: -(score.cp ?? 0) };
}

// ---------- Running the engine ----------

export async function evaluatePosition(
  engine: Engine,
  fen: string,
  search: SearchOptions,
  signal?: AbortSignal,
): Promise<PositionEval> {
  const chess = new Chess(fen);
  const whiteToMove = chess.turn() === 'w';
  if (chess.isCheckmate()) {
    return {
      lines: [],
      terminal: 'checkmate',
      whiteWin: whiteToMove ? 0 : 100,
      white: { mate: 0 },
    };
  }
  if (chess.isDraw() || chess.isStalemate()) {
    return { lines: [], terminal: 'draw', whiteWin: 50, white: { cp: 0 } };
  }
  const lines = await engine.analyze(fen, search, signal);
  const top = lines[0]?.score ?? { cp: 0 };
  const white = whiteToMove ? top : flip(top);
  return { lines, whiteWin: winChance(white), white };
}

/**
 * Evaluates every position of the game that isn't in `initial` yet (so a saved partial
 * analysis resumes). `onUpdate` is called after each position with the analysis so far.
 */
export async function analyzeGame(
  engine: Engine,
  game: ParsedGame,
  mode: AnalysisMode,
  onUpdate: (a: GameAnalysis, done: number, total: number) => void,
  signal?: AbortSignal,
  initial: (PositionEval | undefined)[] = [],
): Promise<GameAnalysis> {
  const fens = [game.startFen, ...game.plies.map((p) => p.fenAfter)];
  const evals: (PositionEval | undefined)[] = fens.map((_, i) => initial[i] ?? undefined);
  await engine.newGame();
  let result = classifyGame(game, evals);
  for (let i = 0; i < fens.length; i++) {
    if (evals[i]) continue;
    evals[i] = await evaluatePosition(engine, fens[i], MODES[mode], signal);
    result = classifyGame(game, evals);
    onUpdate(result, evals.filter(Boolean).length, fens.length);
  }
  return result;
}

// ---------- Classification ----------

/** Pure function: rates every move whose before/after positions have been evaluated. */
export function classifyGame(game: ParsedGame, evals: (PositionEval | undefined)[]): GameAnalysis {
  const { plies: bookPlies, fromUrl } = countBookPlies(game);
  const moves: (MoveAnalysis | undefined)[] = [];
  let inBook = true;

  game.plies.forEach((ply, i) => {
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after) {
      moves.push(undefined);
      return;
    }
    const book: BookMode = inBook && ply.ply <= bookPlies ? (fromUrl ? 'always' : 'if-good') : 'no';
    const move = classifyMove(ply, game.plies[i - 1], before, after, moves[i - 1], book);
    // A guessed book line ends at the first move that isn't good.
    if (book === 'if-good' && move.classification !== 'book') inBook = false;
    moves.push(move);
  });

  const accuracy = {
    white: sideAccuracy(moves, 'w', game.plies),
    black: sideAccuracy(moves, 'b', game.plies),
  };
  return { evals, moves, accuracy, bookPlies };
}

export function classifyMove(
  ply: Ply,
  prevPly: Ply | undefined,
  before: PositionEval,
  after: PositionEval,
  previous: MoveAnalysis | undefined,
  book: BookMode,
): MoveAnalysis {
  const moverIsWhite = ply.color === 'w';
  const toMover = (whiteWin: number) => (moverIsWhite ? whiteWin : 100 - whiteWin);

  const winBefore = toMover(before.whiteWin);
  const winAfter = toMover(after.whiteWin);
  const winLoss = Math.max(0, winBefore - winAfter);

  const playedUci = toUci(ply);
  const best = before.lines[0];
  const bestUci = best?.pv[0];
  const isBest = bestUci === playedUci;
  const bestLineSan = best ? uciLineToSan(ply.fenBefore, best.pv.slice(0, 8)) : [];

  let classification: Classification;
  if (isBest) classification = 'best';
  else if (winLoss < 2) classification = 'excellent';
  else if (winLoss < 5) classification = 'good';
  else if (winLoss < 10) classification = 'inaccuracy';
  else if (winLoss < 20) classification = 'mistake';
  else classification = 'blunder';

  const isGoodMove = classification === 'best' || classification === 'excellent';

  if (book === 'always' || (book === 'if-good' && (isGoodMove || classification === 'good'))) {
    classification = 'book';
  } else if (isGoodMove && winAfter >= 50 && winBefore < 97 && isSacrifice(ply)) {
    classification = 'brilliant';
  } else if (isGoodMove && isOnlyGoodMove(ply, before, winBefore, prevPly)) {
    classification = 'great';
  } else if (
    winLoss >= 10 &&
    previous &&
    (previous.classification === 'mistake' || previous.classification === 'blunder') &&
    // The opponent's mistake handed you an advantage, and this move gave it back.
    winAfter >= 100 - previous.winBefore - 5
  ) {
    classification = 'miss';
  }

  return {
    ply: ply.ply,
    classification,
    winLoss,
    winBefore,
    winAfter,
    accuracy: classification === 'book' ? 100 : moveAccuracy(winLoss),
    playedUci,
    bestUci,
    bestSan: bestLineSan[0],
    bestLineSan,
  };
}

/** "Great": the only move that keeps the position — the engine's second choice is much worse. */
function isOnlyGoodMove(ply: Ply, before: PositionEval, winBefore: number, prevPly?: Ply): boolean {
  if (winBefore >= 97) return false; // already winning (e.g. mate in 1): that's just "best"
  const second = before.lines[1];
  if (!second) return false; // only one legal move: forced, not great
  const winSecond = winChance(second.score);
  if (winSecond >= 85) return false; // still winning easily with other moves
  if (winBefore - winSecond < 15) return false;
  // An obvious recapture is not "great".
  if (prevPly && prevPly.san.includes('x') && prevPly.to === ply.to && ply.san.includes('x')) {
    return false;
  }
  return true;
}

// ---------- Sacrifice detection (for "Brilliant") ----------

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/**
 * Material the given side stands to lose right now: for each of its non-pawn pieces that
 * the opponent attacks, the loss if it gets taken (full value if undefended, otherwise
 * value minus the cheapest attacker). Returns the largest such loss.
 */
function materialAtRisk(chess: Chess, side: Color): number {
  const enemy: Color = side === 'w' ? 'b' : 'w';
  let worst = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.color !== side || sq.type === 'p' || sq.type === 'k') continue;
      const attackers = chess.attackers(sq.square as Square, enemy);
      if (!attackers.length) continue;
      const defended = chess.attackers(sq.square as Square, side).length > 0;
      const cheapest = Math.min(...attackers.map((a) => VALUE[chess.get(a)!.type]));
      const loss = defended ? VALUE[sq.type] - cheapest : VALUE[sq.type];
      worst = Math.max(worst, loss);
    }
  }
  return worst;
}

/** Did this move leave a piece (knight or more) en prise on purpose? */
function isSacrifice(ply: Ply): boolean {
  const before = new Chess(ply.fenBefore);
  const after = new Chess(ply.fenAfter);
  const captured = before.get(ply.to as Square);
  const gained = captured ? VALUE[captured.type] : 0;
  const riskBefore = materialAtRisk(before, ply.color);
  const riskAfter = materialAtRisk(after, ply.color);
  return riskAfter > riskBefore && riskAfter - gained >= 2;
}

// ---------- Book moves ----------

/**
 * chess.com's ECOUrl usually ends with the theory moves, e.g.
 * ".../Scotch-Game-3...exd4-4.Nxd4-Nxd4-5.Qxd4". The last of those is the last book ply.
 * When the URL has no moves (e.g. "French-Defense-Advance-Variation") we guess up to 4 plies,
 * ending the guess at the first move that isn't good.
 */
export type BookMode = 'always' | 'if-good' | 'no';

/** Book plies, and whether they come from chess.com's URL (certain) or a guess. */
export function countBookPlies(game: ParsedGame): { plies: number; fromUrl: boolean } {
  const guess = { plies: Math.min(4, game.plies.length), fromUrl: false };
  const url = game.headers.ECOUrl ?? '';
  const slug = decodeURIComponent(url.split('/').pop() ?? '');
  if (!slug || slug === 'Undefined') return { plies: 0, fromUrl: false };

  const matches = [...slug.matchAll(/(\d+)(\.\.\.|\.)([A-Za-z0-9=+#]+)/g)];
  const last = matches.at(-1);
  if (!last) return guess;

  let ply = Number(last[1]) * 2 - (last[2] === '...' ? 0 : 1);
  const rest = slug.slice((last.index ?? 0) + last[0].length);
  ply += rest.split('-').filter((t) => /^[A-Za-z][A-Za-z0-9=+#]*$/.test(t)).length;

  // Sanity check: the book move named in the URL must match the game.
  const named = stripCheck(last[3]);
  const firstNamedPly = Number(last[1]) * 2 - (last[2] === '...' ? 0 : 1);
  const actual = game.plies[firstNamedPly - 1];
  if (!actual || stripCheck(actual.san) !== named) return guess;

  return { plies: Math.min(ply, game.plies.length), fromUrl: true };
}

// ---------- Helpers ----------

function stripCheck(san: string) {
  return san.replace(/[+#]/g, '');
}

function toUci(ply: Ply): string {
  const promo = ply.san.match(/=([QRBN])/)?.[1]?.toLowerCase() ?? '';
  return ply.from + ply.to + promo;
}

export function uciLineToSan(fen: string, uci: string[]): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const m of uci) {
    try {
      const move = chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
      out.push(move.san);
    } catch {
      break;
    }
  }
  return out;
}

/** Blend of arithmetic and harmonic mean (like Lichess), so blunders weigh more. */
function sideAccuracy(moves: (MoveAnalysis | undefined)[], color: Color, plies: Ply[]) {
  const accs = moves
    .filter((m): m is MoveAnalysis => !!m && plies[m.ply - 1].color === color)
    .map((m) => m.accuracy);
  if (!accs.length) return undefined;
  const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
  const harmonic = accs.length / accs.reduce((a, b) => a + 1 / Math.max(1, b), 0);
  return (mean + harmonic) / 2;
}

export function formatScore(score: Score): string {
  if (score.mate !== undefined) {
    if (score.mate === 0) return '#';
    return `${score.mate > 0 ? '' : '-'}M${Math.abs(score.mate)}`;
  }
  const v = (score.cp ?? 0) / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}
