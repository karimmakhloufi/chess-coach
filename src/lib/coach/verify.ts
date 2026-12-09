import { Chess } from 'chess.js';
import { formatScore } from '../analysis';
import type { Score } from '../engine';
import { checkClaims, type ClaimIssue } from './claims';

// Automatic fact check of Claude's answers. Everything chess-specific that can be checked
// mechanically is: move sequences (legal, and actually from the game or Stockfish),
// evaluations (must match one Stockfish gave), and "piece on square" claims.

/** What an answer may rely on: lines from the game or Stockfish, and Stockfish's evaluations. */
export type Reference = {
  /** `game`: the game's own moves; they're known moves, but board claims are only checked near the selected move. */
  lines: { fen: string; sans: string[]; game?: boolean }[];
  /** From White's point of view. */
  evals: Score[];
  /** Known evaluation of specific positions (by positionKey), e.g. every game position. */
  positionEvals?: Record<string, Score>;
  /** Game positions around the selected move: board claims may refer to these. */
  positions?: string[];
};

export const emptyReference = (): Reference => ({ lines: [], evals: [] });

export function mergeReferences(...refs: Reference[]): Reference {
  return {
    lines: refs.flatMap((r) => r.lines),
    evals: refs.flatMap((r) => r.evals),
    positionEvals: Object.assign({}, ...refs.map((r) => r.positionEvals ?? {})),
    positions: refs.flatMap((r) => r.positions ?? []),
  };
}

export type Issue =
  | { kind: 'illegal'; line: string }
  | { kind: 'unverified'; line: string; fen: string; sans: string[] }
  | { kind: 'eval'; value: string; expected?: string }
  | ClaimIssue;

const SAN = /^(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?)[+#]?$/;

/** "r1bq... w KQkq - 0 4" -> 0-based ply index of the side to move. */
function plyOf(fen: string): number {
  const [, turn, , , , full] = fen.split(' ');
  return (Number(full) - 1) * 2 + (turn === 'b' ? 1 : 0);
}

/** Position key without the move clocks. */
const posKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');
export const positionKey = posKey;
const clean = (san: string) => san.replace(/[+#!?]+$/g, '').replace(/[!?]+/g, '');

/**
 * `ply`: 0-based ply of the first move. `spans[i]`: where move i is written in the text
 * (with its move number when it has one), [start, end).
 */
export type Run = { ply: number; sans: string[]; text: string; spans: [number, number][] };

/** Numbered move sequences in the text, e.g. "5. exd5 Nb4 6. Nc3" or "24...g4". */
export function findRuns(text: string): Run[] {
  const runs: Run[] = [];
  let run: Run | null = null;
  let numberAt: number | null = null; // where a move number written apart ("5. exd5") starts
  const end = () => {
    if (run?.sans.length) runs.push(run);
    run = null;
    numberAt = null;
  };
  for (const token of text.matchAll(/[^\s,;:()"“”«»*]+/g)) {
    const raw = token[0].replace(/…/g, '...');
    const start = token.index;
    const stop = start + token[0].replace(/[.…]+$/, '').length;
    const num = raw.match(/^(\d+)(\.\.\.|\.)(.*)$/);
    if (num) {
      const ply = (Number(num[1]) - 1) * 2 + (num[2] === '...' ? 1 : 0);
      // A move number continues the run only where the run has got to.
      if (!run || ply !== run.ply + run.sans.length) {
        end();
        run = { ply, sans: [], text: '', spans: [] };
      }
      run.text += (run.text ? ' ' : '') + raw.replace(/[.]+$/, (m) => (num[3] ? '' : m));
      const rest = clean(num[3].replace(/[.]+$/, ''));
      if (!rest) {
        numberAt = start;
        continue;
      }
      if (SAN.test(rest)) {
        run.sans.push(rest);
        run.spans.push([start, stop]);
        numberAt = null;
      } else end();
      continue;
    }
    const san = clean(raw.replace(/[.]+$/, ''));
    if (run && SAN.test(san)) {
      run.sans.push(san);
      run.spans.push([numberAt ?? start, stop]);
      numberAt = null;
      run.text += ' ' + raw.replace(/[.]+$/, '');
    } else {
      end();
    }
  }
  end();
  return runs;
}

/** Every position the reference lines pass through, and the moves known from each. */
function index(ref: Reference) {
  const known = new Set<string>(); // posKey|san
  const positions = new Map<string, string>(); // posKey -> fen
  const discussed = new Map<string, string>(); // positions on lines other than the game's
  for (const line of ref.lines) {
    const chess = new Chess(line.fen);
    positions.set(posKey(chess.fen()), chess.fen());
    if (!line.game) discussed.set(posKey(chess.fen()), chess.fen());
    for (const san of line.sans) {
      const before = posKey(chess.fen());
      try {
        const m = chess.move(san);
        known.add(`${before}|${clean(m.san)}`);
        positions.set(posKey(chess.fen()), chess.fen());
        if (!line.game) discussed.set(posKey(chess.fen()), chess.fen());
      } catch {
        break;
      }
    }
  }
  return { known, positions: [...positions.values()], discussed };
}

function parseEval(text: string): Score | null {
  const mate = text.match(/^([+\-−]?)M(\d+)$/);
  if (mate) return { mate: (mate[1] === '-' || mate[1] === '−' ? -1 : 1) * Number(mate[2]) };
  const n = Number(text.replace('−', '-'));
  return Number.isFinite(n) ? { cp: n * 100 } : null;
}

function evalMatches(value: string, known: Score[]): boolean {
  const v = parseEval(value);
  if (!v) return true;
  const tolerance = value.includes('.') ? 15 : 60; // "+7" may stand for +6.6…+7.4
  return known.some((k) =>
    v.mate !== undefined
      ? k.mate !== undefined && (k.mate === v.mate || Math.abs(k.mate) === Math.abs(v.mate))
      : k.mate === undefined && Math.abs((k.cp ?? 0) - (v.cp ?? 0)) <= tolerance,
  );
}

/** Checks an answer against the reference; returns what couldn't be confirmed. */
export function verifyAnswer(text: string, ref: Reference): Issue[] {
  const issues: Issue[] = [];
  const { known, positions, discussed } = index(ref);
  // Where board claims are checked: around the selected move, the lines in the facts and
  // checks, and the positions of any line the answer quotes.
  const claimPositions = new Map(discussed);
  for (const fen of ref.positions ?? []) claimPositions.set(posKey(fen), fen);

  for (const run of findRuns(text)) {
    let legalSomewhere: { fen: string; sans: string[] } | null = null;
    let verified = false;
    let endKey: string | null = null;
    for (const fen of positions.filter((f) => plyOf(f) === run.ply)) {
      const chess = new Chess(fen);
      let ok = true;
      let allKnown = true;
      const sans: string[] = [];
      const passed = [fen];
      for (const san of run.sans) {
        const before = posKey(chess.fen());
        try {
          const m = chess.move(san);
          sans.push(m.san);
          passed.push(chess.fen());
          if (!known.has(`${before}|${clean(m.san)}`)) allKnown = false;
        } catch {
          ok = false;
          break;
        }
      }
      if (ok) {
        endKey ??= posKey(chess.fen());
        for (const f of passed) claimPositions.set(posKey(f), f);
      }
      if (ok && allKnown) {
        verified = true;
        endKey = posKey(chess.fen());
        break;
      }
      if (ok) legalSomewhere ??= { fen, sans };
    }

    // An evaluation written right after a line, e.g. "27. gxf3 (+5.4)", must be that position's.
    const expected = endKey ? ref.positionEvals?.[endKey] : undefined;
    const at = text.indexOf(run.text);
    if (expected && at >= 0) {
      const quoted = text
        .slice(at + run.text.length, at + run.text.length + 30)
        .match(/^[\s,(]*(?:\w+\s+){0,3}?([+\-−]\d+(?:\.\d+)?|[+\-−]?M\d+)(?![\w%]|\.\d)/);
      if (quoted && !evalMatches(quoted[1], [expected])) {
        issues.push({ kind: 'eval', value: quoted[1], expected: formatScore(expected) });
      }
    }
    if (verified) continue;
    if (legalSomewhere) issues.push({ kind: 'unverified', line: run.text, ...legalSomewhere });
    else issues.push({ kind: 'illegal', line: run.text });
  }

  // Evaluations like +6.8, -0.6, (+0.4), M3. Percentages and move numbers don't match.
  for (const m of text.matchAll(/(?<![\w.%])([+\-−]\d+(?:\.\d+)?|[+\-−]?M\d+)(?![\w%]|\.\d)/g)) {
    if (!evalMatches(m[1], ref.evals)) issues.push({ kind: 'eval', value: m[1] });
  }

  issues.push(...checkClaims(text, [...claimPositions.values()]));
  return dedupe(issues);
}

/**
 * For a line that isn't in the reference: the moves after its first unknown move that
 * aren't known either. A "what if" line is trustworthy when its first unknown move is the
 * hypothetical one and every later move is Stockfish's own choice.
 */
export function laterUnknownMoves(fen: string, sans: string[], ref: Reference): { fen: string; uci: string }[] {
  const { known } = index(ref);
  const chess = new Chess(fen);
  const out: { fen: string; uci: string }[] = [];
  let seenUnknown = false;
  for (const san of sans) {
    const before = chess.fen();
    const m = chess.move(san);
    if (known.has(`${posKey(before)}|${clean(m.san)}`)) continue;
    if (seenUnknown) out.push({ fen: before, uci: m.from + m.to + (m.promotion ?? '') });
    seenUnknown = true;
  }
  return out;
}

function dedupe(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = JSON.stringify(i);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Feedback to Claude, listing the problems (with Stockfish's verdict on unverified lines). */
export function issueReport(issues: Issue[], checked: Map<string, string>): string {
  const lines = issues.map((i) => {
    switch (i.kind) {
      case 'illegal':
        return `- "${i.line}" is not a legal sequence of moves in the positions discussed.`;
      case 'unverified':
        return `- "${i.line}" is not a line from the game, the engine facts or your Stockfish checks, and its later moves aren't Stockfish's choices. Stockfish's verdict on where it leads: ${checked.get(i.line) ?? 'not checked'} Keep it only if this supports what you say about it; otherwise replace it with a line from the facts.`;
      case 'eval':
        return i.expected
          ? `- The evaluation ${i.value} is wrong for that position: Stockfish gives ${i.expected}.`
          : `- The evaluation ${i.value} doesn't match any evaluation Stockfish gave for the positions discussed.`;
      case 'relation':
        return `- "${i.claim}": the piece on ${i.from} doesn't attack or defend ${i.to} in any of the positions discussed (or there is no piece on ${i.from}). Check the piece and attack lists.`;
      case 'pin':
        return `- "${i.claim}": there is no pin of ${i.to} by the piece on ${i.from} in the positions discussed. Check the pins in the facts.`;
      case 'piece':
        return `- "${i.claim}": there is no such piece on that square (of that colour) in the positions discussed. Check the piece lists.`;
      case 'state':
        return `- "${i.claim}": the piece on ${i.square} is never ${i.state === 'hanging' ? 'attacked and insufficiently defended' : i.state} in the positions discussed. Check the attack lists.`;
    }
  });
  return `The app's automatic fact check found problems in your last answer:\n${lines.join('\n')}\n\nRewrite your complete answer for the player, fixing these. Use only moves, lines and evaluations from the game, the engine facts or Stockfish checks, and quote evaluations exactly. Don't mention the fact check.`;
}


/** Whether every move of the line is already known from the reference (game, facts, checks). */
export function isKnownLine(ref: Reference, fen: string, sans: string[]): boolean {
  const { known } = index(ref);
  const chess = new Chess(fen);
  for (const san of sans) {
    const before = posKey(chess.fen());
    const m = chess.move(san);
    if (!known.has(`${before}|${clean(m.san)}`)) return false;
  }
  return true;
}
