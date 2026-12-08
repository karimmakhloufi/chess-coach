// Dev-only test bench for the coach: asks the same questions with different setups and has
// Opus grade every answer, to find the best answers for the money. Run from the browser
// console (dev server only):  await __coachEval.run()
// Uses your Claude Code plan through the bridge; nothing is billed to an API key.

import { Chess } from 'chess.js';
import { classifyGame, type GameAnalysis } from '../analysis';
import { fetchArchives, fetchMonthGames, userColor, type ChessComGame } from '../chesscom';
import { parseGame, type ParsedGame } from '../game';
import { loadAnalysis } from '../storage';
import { answerQuestion, itemsCost, type Board } from './answer';
import { boardFor } from './board';
import { buildGameContext, moveName } from './context';
import { callBridge, claudeCodeProvider, visibleText, type Effort, type ModelId } from './providers';

export type EvalConfig = { name: string; model: ModelId; effort: Effort; facts: boolean; review?: boolean };

export const CONFIGS: EvalConfig[] = [
  { name: 'Opus medium, no facts (before)', model: 'claude-opus-5-5', effort: 'medium', facts: false },
  { name: 'Opus low', model: 'claude-opus-5-5', effort: 'low', facts: true },
  { name: 'Sonnet low', model: 'claude-sonnet-5-5', effort: 'low', facts: true },
  { name: 'Haiku low', model: 'claude-haiku-5-5', effort: 'low', facts: true },
  { name: 'Sonnet low + review', model: 'claude-sonnet-5-5', effort: 'low', facts: true, review: true },
];

type Question = {
  id: string;
  kind: 'explain' | 'better' | 'typed';
  text: string;
  game: ChessComGame;
  parsed: ParsedGame;
  analysis: GameAnalysis;
  index: number;
};

export type EvalResult = {
  question: string;
  kind: Question['kind'];
  config: string;
  answer: string;
  costUsd: number;
  calls: number;
  checks: number;
  seconds: number;
  correctness?: number;
  helpfulness?: number;
  judgeNote?: string;
  /** Fixes the fact check asked for, and the Stockfish output the answer could rely on. */
  fixes?: number;
  checkText?: string;
  error?: string;
};

const state: { results: EvalResult[]; progress: string } = { results: [], progress: 'idle' };
export const status = () => state.progress;
export const results = () => state.results;

/** Saved, complete analyses of the user's recent games, with their PGNs from chess.com. */
async function loadGames(username: string, max: number) {
  const games: { game: ChessComGame; parsed: ParsedGame; analysis: GameAnalysis }[] = [];
  // Newest months first (URLs end in /YYYY/MM, so they sort by date).
  const archives = (await fetchArchives(username)).sort().reverse().slice(0, 6);
  for (const url of archives) {
    for (const game of await fetchMonthGames(url)) {
      const stored = await loadAnalysis(game.uuid);
      if (!stored?.complete) continue;
      const parsed = parseGame(game.pgn);
      const evals = stored.evals.map((e) => e ?? undefined);
      games.push({ game, parsed, analysis: classifyGame(parsed, evals) });
      if (games.length >= max) return games;
    }
  }
  return games;
}

/** Five questions per game: the kinds of things a player asks. */
function pickQuestions(username: string, list: Awaited<ReturnType<typeof loadGames>>): Question[] {
  const out: Question[] = [];
  const severity = { blunder: 5, miss: 4, mistake: 3, inaccuracy: 2 } as Record<string, number>;
  for (const { game, parsed, analysis } of list) {
    const me = userColor(game, username) === 'white' ? 'w' : 'b';
    const ranked = (color: 'w' | 'b') =>
      parsed.plies
        .map((p, i) => ({ p, i, m: analysis.moves[i] }))
        .filter((x) => x.p.color === color && x.m && severity[x.m.classification])
        .sort((a, b) => severity[b.m!.classification] - severity[a.m!.classification] || b.m!.winLoss - a.m!.winLoss);
    const mine = ranked(me);
    const theirs = ranked(me === 'w' ? 'b' : 'w');
    const add = (kind: Question['kind'], index: number, text: string) =>
      out.push({ id: `${game.uuid}:${index}:${kind}`, kind, text, game, parsed, analysis, index });

    if (mine[0]) {
      const name = moveName(mine[0].p);
      add('explain', mine[0].i + 1, `Why is ${name} rated like this?`);
      add('better', mine[0].i + 1, `What should I have played instead of ${name}, and why?`);
      // A "what if" about the engine's second choice, which needs a real check.
      const second = analysis.evals[mine[0].i]?.lines[1]?.pv[0];
      const alt = second ? sanOf(mine[0].p.fenBefore, second) : undefined;
      if (alt) add('typed', mine[0].i + 1, `What if I had played ${alt} instead of ${name}? Would that have been OK?`);
    }
    if (mine[1]) add('typed', mine[1].i + 1, `I don't get why ${moveName(mine[1].p)} is bad. What was the threat I missed?`);
    if (theirs[0]) add('explain', theirs[0].i + 1, `Why is ${moveName(theirs[0].p)} rated like this?`);
  }
  return out;
}

function sanOf(fen: string, uci: string): string | undefined {
  try {
    return new Chess(fen).move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
    }).san;
  } catch {
    return undefined;
  }
}

function boardOf(q: Question, facts: boolean, username: string): Board {
  return boardFor({
    fen: q.parsed.plies[q.index - 1].fenAfter,
    plies: q.parsed.plies,
    index: q.index,
    evals: q.analysis.evals,
    moves: q.analysis.moves,
    playerColor: userColor(q.game, username) === 'white' ? 'w' : 'b',
    facts,
  });
}

async function pool<T>(tasks: (() => Promise<T>)[], size: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]();
      }
    }),
  );
  return out;
}

const JUDGE_SYSTEM = `You grade answers from a chess coaching assistant. The coached player's rating is in the game record. You are given the whole game (every move with its Stockfish rating and evaluation), the question, reliable engine facts about the position, any Stockfish checks the assistant ran, and the answer. Judge:
- correctness (1-5): 5 = every chess claim is right: consistent with the game, the engine facts and the checks, with correct piece locations and legal moves; 4 = one small imprecision that doesn't mislead; 3 = a minor factual slip; 1-2 = a wrong move, threat, evaluation or piece location, or a claim contradicting the facts. Statements about what happened in the game are correct if the game record supports them. Use the piece lists for piece locations.
The app is in French: answers are in French by design, even to English questions. Never mark down for the language.
- helpfulness (1-5): 5 = clearly explains the concrete reason in a way a player of that rating can use; 1 = vague, off-topic, or confusing.
Reply with only one line of JSON: {"correctness": n, "helpfulness": n, "note": "<one short sentence naming the main error or strength>"}`;

async function judge(q: Question, answer: string, checks: string, context: string, username: string) {
  const board = boardOf(q, true, username).note;
  const { text } = await callBridge(
    {
      system: JUDGE_SYSTEM,
      prompt: `<game>\n${context}\n</game>\n<question>${q.text}</question>\n<board>\n${board}\n</board>\n<stockfish_checks>\n${checks || 'none'}\n</stockfish_checks>\n<answer>\n${answer}\n</answer>`,
      model: 'claude-opus-5-5',
      effort: 'medium',
    },
    () => {},
  );
  const m = text.match(/\{[\s\S]*\}/);
  const parsed = m ? JSON.parse(m[0]) : {};
  return { correctness: Number(parsed.correctness), helpfulness: Number(parsed.helpfulness), note: String(parsed.note ?? '') };
}

/** Runs every question with every setup, then grades the answers. */
export async function run(opts: { games?: number; parallel?: number; configs?: EvalConfig[] } = {}) {
  const username = localStorage.getItem('chess-review:username') ?? 'pete_doherty';
  const configs = opts.configs ?? CONFIGS;
  state.results = [];

  state.progress = 'loading games';
  const games = await loadGames(username, opts.games ?? 4);
  const questions = pickQuestions(username, games);
  const contexts = new Map(games.map((g) => [g.game.uuid, buildGameContext(g.game, g.parsed, g.analysis, username)]));

  const total = questions.length * configs.length;
  let done = 0;
  const tasks = questions.flatMap((q) =>
    configs.map((c) => async () => {
      const started = performance.now();
      const result: EvalResult = { question: q.text, kind: q.kind, config: c.name, answer: '', costUsd: 0, calls: 0, checks: 0, seconds: 0 };
      try {
        const items = await answerQuestion(
          claudeCodeProvider,
          { model: c.model, effort: c.effort },
          contexts.get(q.game.uuid)!,
          boardOf(q, c.facts, username),
          [],
          q.text,
          new AbortController().signal,
          {},
          c.review,
        );
        const replies = items.filter((i) => i.role === 'assistant');
        result.answer = visibleText(replies.at(-1)?.text ?? '');
        result.costUsd = itemsCost(items.slice(1)) ?? 0;
        result.calls = replies.length;
        const tools = items.filter((i) => i.role === 'tool');
        result.checks = tools.reduce((s, t) => s + t.results.length, 0);
        result.fixes = items.filter((i) => i.role === 'user' && i.hidden).length;
        // Includes the fact check's own Stockfish verdicts, which the final answer may use.
        result.checkText = [
          ...tools.flatMap((t) => t.results.map((r) => r.output)),
          ...items.flatMap((i) => (i.role === 'user' && i.hidden ? [i.text] : [])),
        ].join('\n\n');
      } catch (e) {
        result.error = String(e);
      }
      result.seconds = (performance.now() - started) / 1000;
      state.results.push(result);
      state.progress = `answering ${++done}/${total}`;
      return { q, result };
    }),
  );
  const answered = await pool(tasks, opts.parallel ?? 4);

  let graded = 0;
  await pool(
    answered.map(({ q, result }) => async () => {
      if (result.answer) {
        try {
          const g = await judge(q, result.answer, result.checkText ?? '', contexts.get(q.game.uuid)!, username);
          result.correctness = g.correctness;
          result.helpfulness = g.helpfulness;
          result.judgeNote = g.note;
        } catch (e) {
          result.judgeNote = `judge failed: ${e}`;
        }
      }
      state.progress = `grading ${++graded}/${answered.length}`;
    }),
    opts.parallel ?? 4,
  );
  state.progress = 'done';
  localStorage.setItem('chess-review:coach-eval', JSON.stringify(state.results));
  return summary();
}

/** Average cost, quality and speed per setup (and per question kind). */
export function summary() {
  const rows = new Map<string, EvalResult[]>();
  for (const r of state.results) {
    for (const key of [r.config, `${r.config} · ${r.kind === 'typed' ? 'typed' : 'buttons'}`]) {
      rows.set(key, [...(rows.get(key) ?? []), r]);
    }
  }
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
  return [...rows].map(([config, rs]) => ({
    config,
    n: rs.length,
    errors: rs.filter((r) => r.error).length,
    costUsd: +avg(rs.map((r) => r.costUsd)).toFixed(4),
    seconds: +avg(rs.map((r) => r.seconds)).toFixed(1),
    calls: +avg(rs.map((r) => r.calls)).toFixed(2),
    fixes: +avg(rs.map((r) => r.fixes ?? 0)).toFixed(2),
    perfect: `${rs.filter((r) => r.correctness === 5).length}/${rs.length}`,
    correctness: +avg(rs.filter((r) => r.correctness).map((r) => r.correctness!)).toFixed(2),
    helpfulness: +avg(rs.filter((r) => r.helpfulness).map((r) => r.helpfulness!)).toFixed(2),
  }));
}
