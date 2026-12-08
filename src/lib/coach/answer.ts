import type { ChatItem, ChatProvider, ReplyParams } from './providers';
import { visibleText } from './providers';
import { checkLabel, runCheck } from './stockfish';
import { evaluatePosition } from '../analysis';
import { getExploreEngine } from '../engine';
import { autoFix } from './autofix';
import { precheck } from './precheck';
import { issueReport, laterUnknownMoves, mergeReferences, verifyAnswer, type Reference } from './verify';

/** Stockfish rounds per answer, so a confused reply can't loop forever. */
const MAX_ROUNDS = 4;
/** Times the fact check may send an answer back to Claude (after that, code drops what is wrong). */
const MAX_REVISIONS = 1;
/** Reviews per answer. */
const MAX_REVIEWS = 1;
/** Unverified lines the fact check runs through Stockfish per revision. */
const MAX_AUTO_CHECKS = 3;

/** The board when the question is asked: the note for Claude, positions checks start from, and what answers may quote. */
export type Board = {
  note: string;
  fen: string;
  fenBefore?: string;
  ref: Reference;
  /** Code-written answers to the quick buttons (no Claude call). */
  quick?: { explain: string; better: string };
};

export type AnswerHooks = {
  /** Called whenever the conversation grows (question, reply, Stockfish results). */
  onItems?: (items: ChatItem[]) => void;
  /** The reply being written, or null between replies. */
  onStreaming?: (text: string | null) => void;
  /** e.g. "Stockfish is checking 5. exd5 Nce7…", or null. */
  onStatus?: (status: string | null) => void;
};

/**
 * Asks one question, runs the Stockfish checks Claude requests, then fact-checks the
 * answer and has Claude fix anything that can't be confirmed. Returns the whole
 * conversation including the new items (superseded drafts and fix requests are hidden).
 */
export async function answerQuestion(
  provider: ChatProvider,
  params: ReplyParams,
  context: string,
  board: Board,
  previous: ChatItem[],
  question: string,
  signal: AbortSignal,
  hooks: AnswerHooks = {},
  /** Have a second Claude pass review the answer against the facts (more accurate, ~2x cost). */
  review = false,
): Promise<ChatItem[]> {
  const start = previous.length;
  // Moves named in the question are checked with Stockfish before asking, saving Claude a round.
  const pre = await precheck(question, board, signal, (s) => hooks.onStatus?.(s));
  let history: ChatItem[] = [...previous, { role: 'user', text: question, board: board.note + pre.note }];
  let ref = mergeReferences(board.ref, pre.ref);
  let revisions = 0;
  let reviewsLeft = review ? MAX_REVIEWS : 0;
  hooks.onItems?.(history);
  try {
    for (let round = 0; ; round++) {
      hooks.onStatus?.(null);
      hooks.onStreaming?.('');
      const turn = await provider.reply(params, context, history, (t) => hooks.onStreaming?.(t), signal);
      history = [...history, { role: 'assistant', ...turn, model: params.model }];
      hooks.onStreaming?.(null);
      hooks.onItems?.(history);

      // Claude asked Stockfish for something: run it and continue.
      if (turn.calls.length && round < MAX_ROUNDS) {
        const results = [];
        for (const call of turn.calls) {
          if (!call.check) {
            results.push({ id: call.id, label: 'une demande invalide', output: call.error ?? 'Invalid input.' });
            continue;
          }
          const fen = call.check.start === 'before_move' ? (board.fenBefore ?? board.fen) : board.fen;
          const label = checkLabel(fen, call.check);
          hooks.onStatus?.(`Stockfish vérifie ${label}…`);
          const check = await runCheck(fen, call.check.moves, signal);
          ref = mergeReferences(ref, check.ref);
          results.push({ id: call.id, label, output: check.text });
        }
        history = [...history, { role: 'tool', results }];
        hooks.onItems?.(history);
        continue;
      }

      // A finished answer: fact-check it.
      let text = visibleText(turn.text);
      let issues = verifyAnswer(text, ref);
      if (issues.some((i) => i.kind === 'unverified')) {
        hooks.onStatus?.('Vérification de la réponse…');
        const confirmed = new Set<string>();
        for (const issue of issues) {
          if (issue.kind !== 'unverified') continue;
          if (await followsStockfish(issue.fen, issue.sans, ref, signal)) {
            ref = mergeReferences(ref, { lines: [{ fen: issue.fen, sans: issue.sans }], evals: [] });
            confirmed.add(issue.line);
          }
        }
        issues = issues.filter((i) => !(i.kind === 'unverified' && confirmed.has(i.line)));
      }

      // Fix in code what code can (wrong evaluations; a few bad sentences, or any left after
      // the rewrite), instead of another round trip.
      const fixed = autoFix(text, issues, revisions >= MAX_REVISIONS);
      if (fixed.text !== text) {
        text = fixed.text;
        const last = history[history.length - 1];
        if (last.role === 'assistant') history[history.length - 1] = { ...last, text, apiContent: undefined };
        hooks.onItems?.(history);
      }
      issues = fixed.rest;
      if (revisions >= MAX_REVISIONS) return history;

      // Mechanically sound: optionally have a reviewer check the reasoning itself.
      if (!issues.length && reviewsLeft > 0) {
        reviewsLeft--;
        hooks.onStatus?.('Relecture de la réponse…');
        const checks = history
          .slice(start)
          .flatMap((i) => (i.role === 'tool' ? i.results.map((r) => r.output) : []))
          .join('\n\n');
        const verdict = await provider.complete(
          { model: params.model, effort: 'medium' },
          REVIEW_SYSTEM,
          `<game>\n${context}\n</game>\n<board>\n${board.note}\n</board>\n<stockfish_checks>\n${checks || 'none'}\n</stockfish_checks>\n<question>${question}</question>\n<answer>\n${text}\n</answer>`,
          signal,
        );
        const problems = parseReview(verdict.text);
        if (!problems.length) {
          const last = history[history.length - 1];
          if (last.role === 'assistant') history[history.length - 1] = { ...last, reviewCostUsd: verdict.costUsd ?? 0 };
          return history;
        }
        revisions++;
        const last = history[history.length - 1];
        if (last.role === 'assistant') history[history.length - 1] = { ...last, superseded: true };
        history = [
          ...history,
          {
            role: 'user',
            text: `A reviewer checked your last answer against the facts and found:\n${problems.map((p) => `- "${p.claim}": ${p.correction}`).join('\n')}\n\nRewrite your complete answer for the player, fixing these. Don't mention the review.`,
            board: '',
            hidden: true,
            reviewCostUsd: verdict.costUsd ?? 0,
          },
        ];
        hooks.onItems?.(history);
        continue;
      }
      if (!issues.length) return history;
      revisions++;
      hooks.onStatus?.('Vérification de la réponse…');
      const checked = new Map<string, string>();
      for (const issue of issues.filter((i) => i.kind === 'unverified').slice(0, MAX_AUTO_CHECKS)) {
        if (issue.kind !== 'unverified') continue;
        const check = await runCheck(issue.fen, issue.sans, signal);
        ref = mergeReferences(ref, check.ref);
        checked.set(issue.line, check.text);
      }
      const last = history[history.length - 1];
      if (last.role === 'assistant') history[history.length - 1] = { ...last, superseded: true };
      history = [...history, { role: 'user', text: issueReport(issues, checked), board: '', hidden: true }];
      hooks.onItems?.(history);
    }
  } finally {
    hooks.onStreaming?.(null);
    hooks.onStatus?.(null);
  }
}

const REVIEW_SYSTEM = `You are a strict fact-checker for a chess coach's answer to a player (their rating is in the game record). You get the game record, the engine facts (piece lists, attack lists, Stockfish lines and evaluations), any Stockfish checks, the question and the answer.

Go through the answer sentence by sentence. For every concrete chess claim, verify it against the facts yourself instead of trusting the answer:
- piece locations, using the piece lists;
- attacks, defences, pins, and what stands between two pieces: trace the squares one by one on the piece lists (adjacent squares have nothing between them; a piece blocks a line only if it is on a square of that line);
- what a move threatens, allows or stops, and which move is really to blame (a threat may already have existed before the move);
- threats the player faced, using the "threats faced" facts;
- material counts (from the material facts, never from evaluations) and evaluations (from the facts and checks).
Also flag an omission when, without it, the explanation would mislead. Ignore style and length.

Reply with JSON only: {"problems": [{"claim": "<quote from the answer>", "correction": "<the correct fact>"}]}
Use an empty list when every claim is correct.`;

/** The reviewer's problem list; empty when it found nothing (or replied in an unexpected form). */
function parseReview(text: string): { claim: string; correction: string }[] {
  const json = text.match(/\{[\s\S]*\}/);
  if (!json) return [];
  try {
    const problems = (JSON.parse(json[0]) as { problems?: unknown }).problems;
    if (!Array.isArray(problems)) return [];
    return problems
      .filter((p): p is { claim: string; correction: string } => typeof p?.claim === 'string' && typeof p?.correction === 'string')
      .slice(0, 8);
  } catch {
    return [];
  }
}

/** Quick search: is a move Stockfish's own choice? */
const CONFIRM_SEARCH = { depth: 30, movetime: 300, multiPv: 1 };

/**
 * A "what if" line is fine when, after its first hypothetical move, every unknown move
 * is the one Stockfish would play (e.g. "5...Qxd5?? 6. Qxd5" winning the queen).
 */
async function followsStockfish(fen: string, sans: string[], ref: Reference, signal: AbortSignal): Promise<boolean> {
  for (const step of laterUnknownMoves(fen, sans, ref)) {
    const ev = await evaluatePosition(getExploreEngine(), step.fen, CONFIRM_SEARCH, signal);
    if (ev.lines[0]?.pv[0] !== step.uci) return false;
  }
  return true;
}

/** The answer's items after question `userIndex`: replies and checks up to the next question. */
export function answerItems(items: ChatItem[], userIndex: number): ChatItem[] {
  const out: ChatItem[] = [];
  for (let i = userIndex + 1; i < items.length && !(items[i].role === 'user' && !isHidden(items[i])); i++) {
    out.push(items[i]);
  }
  return out;
}

export const isHidden = (item: ChatItem) =>
  (item.role === 'user' && !!item.hidden) || (item.role === 'assistant' && !!item.superseded);

/** Total cost of the given items at API prices (replies and reviews); undefined if unknown. */
export function itemsCost(items: ChatItem[]): number | undefined {
  let total = 0;
  for (const it of items) {
    if (it.role === 'assistant') {
      if (it.costUsd === undefined) return undefined;
      total += it.costUsd + (it.reviewCostUsd ?? 0);
    } else if (it.role === 'user' && it.hidden) {
      total += it.reviewCostUsd ?? 0;
    }
  }
  return total;
}
