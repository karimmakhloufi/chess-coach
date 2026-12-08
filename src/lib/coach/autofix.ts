import type { Issue } from './verify';

// Fixes an answer in code instead of sending it back to Claude: wrong evaluations are
// replaced by Stockfish's, and sentences with claims that don't hold are dropped.

/** Kinds whose sentence can simply be dropped. Lines need Claude unless it's the last chance. */
const DROPPABLE = new Set<Issue['kind']>(['piece', 'relation', 'pin', 'state', 'eval']);
/** Most of an answer that may be dropped before asking Claude to rewrite it instead. */
const MAX_DROPPED_SHARE = 1 / 3;

export function autoFix(text: string, issues: Issue[], final: boolean): { text: string; rest: Issue[] } {
  let out = text;
  let rest: Issue[] = [];
  for (const i of issues) {
    if (i.kind === 'eval' && i.expected && out.includes(i.value)) out = out.replace(i.value, i.expected);
    else rest.push(i);
  }
  if (!rest.length) return { text: out, rest };
  if (!final && rest.some((i) => !DROPPABLE.has(i.kind))) return { text: out, rest };

  const markers = rest.map(marker);
  const lines = out.split('\n').map((l) => sentences(l));
  const total = lines.reduce((n, l) => n + l.length, 0);
  let dropped = 0;
  const kept = lines.map((l) =>
    l.filter((s) => {
      const bad = markers.some((m) => m(s));
      if (bad) dropped++;
      return !bad;
    }),
  );
  if (!dropped || dropped === total) return { text: out, rest };
  if (!final && dropped / total > MAX_DROPPED_SHARE) return { text: out, rest };

  const joined = kept
    .map((l, i) => {
      const s = l.join(' ');
      // A bullet or line that lost all its sentences goes; its leading "- " alone is empty.
      return lines[i].length && (!s.trim() || /^\s*[-*]\s*$/.test(s)) ? null : s;
    })
    .filter((l): l is string => l !== null)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // Anything not found in a sentence still needs Claude (unless this was the last chance).
  return { text: joined, rest: final ? [] : rest.filter((_, k) => !found(lines, markers[k])) };
}

function found(lines: string[][], m: (s: string) => boolean): boolean {
  return lines.some((l) => l.some(m));
}

/** Splits a line into sentences ("12. Nf3" is not a sentence end). */
function sentences(line: string): string[] {
  return line.split(/(?<=[^\d\s][.!?]["')*]*)\s+(?=\S)/);
}

/** Whether a sentence contains the problem. */
function marker(i: Issue): (s: string) => boolean {
  switch (i.kind) {
    case 'eval':
      return (s) => s.includes(i.value);
    case 'illegal':
    case 'unverified': {
      const tokens = i.line.split(' ');
      return (s) => tokens.every((t) => s.includes(t));
    }
    default:
      return (s) => s.includes(i.claim);
  }
}
