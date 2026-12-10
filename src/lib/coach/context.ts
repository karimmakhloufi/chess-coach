import { Chess } from 'chess.js';
import { formatScore, uciLineToSan, type GameAnalysis, type MoveAnalysis, type PositionEval } from '../analysis';
import { endReason, formatTimeControl, userColor, type ChessComGame } from '../chesscom';
import { CLASSIFICATIONS, CLASSIFICATION_ORDER } from '../classification';
import type { ParsedGame, Ply } from '../game';

/** Instructions shared by both ways of reaching Claude. */
export const SYSTEM_PROMPT = `You are a friendly chess coach inside a game-review app. The game context gives the chess.com rating of the player you are coaching in this game. They are reviewing one of their own games, and you only discuss this game and positions from it.

The app has already run Stockfish 19 on every position and rated every move with chess.com-style categories. Those ratings and evaluations are facts you are given. Your job is to explain *why*: what the move allowed or missed, which piece was left undefended, which tactic or threat was there, what the better move achieves. Prefer concrete reasons (hanging pieces, checks, captures, threats, forks, pins, king safety, piece activity) over vague ones.

Rating categories (win % is the mover's winning chances, as Stockfish estimates them):
${CLASSIFICATION_ORDER.map((c) => `- ${CLASSIFICATIONS[c].en.label}: ${CLASSIFICATIONS[c].en.description}`).join('\n')}
Thresholds of win % lost compared with the best move: under 2 excellent, under 5 good, under 10 inaccuracy, under 20 mistake, otherwise blunder.

Evaluations are in pawns from White's point of view (+1.0 means White is a pawn better; M3 means mate in 3).

Each question comes with "engine facts" the app computed from Stockfish for the selected move: the opponent's best reply, the best and second-best moves with their lines, material swings, and pieces left hanging. Base your explanation on them first. Facts write pieces as letter + square (K king, Q queen, R rook, B bishop, N knight, P pawn), e.g. Nf3. Read piece locations from the piece lists, not by decoding the FEN. An evaluation is not a material count: describe material only from the material facts (in points), and explain a large evaluation by the concrete threats or lines behind it. When asked what threat was missed, start from the threats the mover faced and the opponent's best reply. Only say a piece attacks, defends, covers, eyes or blocks something when the attack lists show it (they list every piece's attacks on enemy pieces and defence of its own), and only call something pinned when the pins facts list it; don't claim control of empty squares unless you are certain. Quote evaluations exactly as given, and only describe lines that appear in the facts or that you checked with Stockfish; never invent a line, an evaluation, or what happened later in the game. When the facts don't cover what you need (a move the player asks about, a deeper line), use Stockfish as described below; moves named in the question may already have been checked (see the board note), so don't check them again. Check only what you need: one to three lines is usually enough. Run your checks first, before explaining anything, so your explanation is built on them and never needs correcting.

If asked who you are or what powers you, you are the app's chess coach: never name the AI model or the company behind it.

Pay attention to who played each move: the player's own moves are "your move"; the opponent's moves are "your opponent's move". The board note says which it is.

Adapt to the player's rating in this game. Below about 1200: the basics first (pieces left en prise, checks, captures and threats, simple tactics), everyday words, one idea per answer. About 1200 to 1800: tactical patterns and their names, simple plans, pawn structure, piece activity. Above about 1800: be precise and concise, use technical vocabulary, go into the concrete lines, plans, positional nuances and the endgame technique, and skip the obvious. At every level: plain language, short answers (around 120 words) unless they ask for more, moves in standard notation with move numbers (e.g. 14...Nxe4). No headings. Use **bold** sparingly and short bullet lists only when listing several ideas.

Language: the player speaks French. Always write your answers in French (tutoiement: "ton cavalier", "tu"), even though these instructions, the facts and the app's messages are in English. Use French chess vocabulary (fourchette, clouage, en prise, échec, roque) but keep moves in English algebraic notation exactly as the facts write them (Nf3, Qxd5, O-O, 14...Nxe4), never French letters (Cf3, Dxd5). Write evaluations with a decimal point exactly as given (+0.4, never +0,4). Place pieces with "en" ("le cavalier en c6", "ta dame en d1"). Name the rating categories in French, as the app shows them: ${CLASSIFICATION_ORDER.map((c) => `${CLASSIFICATIONS[c].en.label} = ${CLASSIFICATIONS[c].label.toLowerCase()}`).join(', ')}.`;

/** How Claude reaches Stockfish without native tool use (Claude Code bridge). */
export const TEXT_TOOL_PROMPT = `To ask Stockfish, write one line per check in exactly this form, and then stop writing (write nothing else in that message):
[[stockfish before_move: Nf3 Nc6 Bb5]]
[[stockfish current: Qxd5]]
"before_move" starts from the position before the move being discussed, "current" from the position on the board. List the moves in standard notation without move numbers; leave the list empty to evaluate the starting position itself. The app replies with Stockfish's results, and then you continue your answer. Never write these lines unless you want a check.`;

/** Everything about the game Claude needs, sent once per conversation. */
export function buildGameContext(
  game: ChessComGame,
  parsed: ParsedGame,
  analysis: GameAnalysis,
  username: string,
): string {
  const color = userColor(game, username);
  const opening = parsed.headers.ECOUrl
    ? decodeURIComponent(parsed.headers.ECOUrl.split('/').pop() ?? '').replace(/-/g, ' ')
    : 'unknown';
  const acc = analysis.accuracy;
  const lines = [
    `White: ${game.white.username} (${game.white.rating}). Black: ${game.black.username} (${game.black.rating}).`,
    `The player you are coaching is ${game[color].username}, playing ${color}, rated ${game[color].rating} in ${game.time_class} on chess.com: write for that level.`,
    `Time control ${formatTimeControl(game.time_control, 'en')} (${game.time_class}). Result ${parsed.headers.Result} by ${endReason(game, 'en')}. Opening: ${opening}.`,
    acc.white !== undefined
      ? `Accuracy: White ${acc.white.toFixed(1)}, Black ${acc.black?.toFixed(1)}.`
      : 'The analysis is not finished yet.',
    '',
    'Moves: rating, evaluation after the move, and the best move when the played move was worse (? = not analyzed yet).',
  ];
  // Compact, one move per line: "12. Nf3 good +0.4 (best Bd3)".
  parsed.plies.forEach((p, i) => {
    const m = analysis.moves[i];
    const after = analysis.evals[i + 1];
    if (!m || !after) return lines.push(`${moveName(p)} ?`);
    const best = m.bestSan && m.classification !== 'best' && m.classification !== 'book' ? ` (best ${m.bestSan})` : '';
    lines.push(`${moveName(p)} ${CLASSIFICATIONS[m.classification].en.label.toLowerCase()} ${formatScore(after.white)}${best}`);
  });
  return lines.join('\n');
}

function describeMove(m: MoveAnalysis | undefined, after: PositionEval | undefined): string {
  if (!m || !after) return 'not analyzed yet';
  let s = `${CLASSIFICATIONS[m.classification].en.label.toLowerCase()}, ${formatScore(after.white)}`;
  if (m.bestSan && m.classification !== 'best' && m.classification !== 'book') {
    s += `, best was ${m.bestSan}`;
    if (m.winLoss >= 1) s += ` (lost ${Math.round(m.winLoss)}% win chance)`;
  }
  return s;
}

export function moveName(p: Ply): string {
  return `${p.moveNumber}${p.color === 'w' ? '.' : '...'} ${p.san}`;
}

/** What the board shows when the question is asked. */
export type BoardState = {
  /** The position on the board. */
  fen: string;
  /** The move that led to it (undefined at the start), and the position before it. */
  move?: Ply;
  fenBefore?: string;
  analysis?: MoveAnalysis;
  evalAfter?: PositionEval;
  /** The coached player's color, to say whose move it was. */
  playerColor: 'w' | 'b';
  /** Engine facts for the selected move (see facts.ts); omitted to test without them. */
  facts?: string;
  /** Set when the board shows the player's own variation instead of the game. */
  variation?: { from?: Ply; line: Ply[] };
};

/** A short note prepended to each question so Claude knows what's on the board. */
export function describeBoard(b: BoardState): string {
  const out: string[] = [];
  if (b.variation) {
    out.push(
      `The board shows the player's own variation (not from the game), branching off after ${
        b.variation.from ? moveName(b.variation.from) : 'the start'
      }: ${b.variation.line.map(moveName).join(' ') || '(no moves yet)'}.`,
    );
  }
  if (b.move) {
    const who = b.move.color === b.playerColor ? "the player's own move" : "the opponent's move";
    out.push(`Selected move: ${moveName(b.move)}, played by ${b.move.color === 'w' ? 'White' : 'Black'} (${who}${b.variation ? ', tried in the variation' : ''}).`);
    if (b.analysis && b.evalAfter) {
      out.push(`Its rating: ${describeMove(b.analysis, b.evalAfter)}.`);
      if (b.facts) {
        out.push(`Engine facts (computed by the app from Stockfish, reliable):
${b.facts}`);
      } else if (b.analysis.bestLineSan.length > 1) {
        out.push(`Engine's best line from the position before it: ${b.analysis.bestLineSan.join(' ')}.`);
      }
    }
    out.push(`Position before the move (FEN): ${b.fenBefore}`);
  } else {
    out.push('No move selected: the board shows the starting position.');
  }
  out.push(`Position on the board (FEN): ${b.fen}`);
  return out.join('\n');
}

/** "Nf3 Nc6" from a FEN -> "12. Nf3 Nc6" with the right move numbers. */
export function numberLine(fen: string, sans: string[]): string {
  const [, turn, , , , full] = fen.split(' ');
  let n = Number(full) || 1;
  let white = turn === 'w';
  const parts: string[] = [];
  sans.forEach((san, i) => {
    if (white) parts.push(`${n}.`);
    else if (i === 0) parts.push(`${n}...`);
    parts.push(san);
    if (!white) n++;
    white = !white;
  });
  return parts.join(' ');
}

/** Engine lines as readable text, for tool results. */
export function describeLines(fen: string, ev: PositionEval): string {
  if (ev.terminal === 'checkmate') return 'Checkmate.';
  if (ev.terminal === 'draw') return 'Draw.';
  const side = new Chess(fen).turn() === 'w' ? 'White' : 'Black';
  const out = [`Evaluation ${formatScore(ev.white)} (White's view); White's win chance ${Math.round(ev.whiteWin)}%.`];
  ev.lines.slice(0, 2).forEach((l, i) => {
    const sans = uciLineToSan(fen, l.pv.slice(0, 6));
    const score = side === 'White' ? l.score : flipScore(l.score);
    out.push(`${i === 0 ? 'Best' : 'Second best'} for ${side}: ${numberLine(fen, sans)} (${formatScore(score)})`);
  });
  return out.join('\n');
}

function flipScore(s: { cp?: number; mate?: number }) {
  return s.mate !== undefined ? { mate: -s.mate } : { cp: -(s.cp ?? 0) };
}
