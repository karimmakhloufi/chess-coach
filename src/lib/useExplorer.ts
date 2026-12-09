import { Chess } from 'chess.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  classifyMove,
  evaluatePosition,
  EXPLORE_SEARCH,
  type MoveAnalysis,
  type PositionEval,
} from './analysis';
import { getExploreEngine } from './engine';
import type { ParsedGame, Ply } from './game';

/**
 * A line of moves you try yourself, branching off the game at `baseIndex`
 * (0 = start position, n = after the game's ply n).
 */
type Line = { baseIndex: number; plies: Ply[] };

export type Explorer = ReturnType<typeof useExplorer>;

/**
 * State for "try a move": the variation, the selected position in it, and a rating
 * for each move (evaluated with a second engine, one position at a time).
 */
export function useExplorer(game: ParsedGame, gameEvals: (PositionEval | undefined)[]) {
  const [line, setLine] = useState<Line | null>(null);
  const [index, setIndex] = useState(0); // 0 = base position, k = after variation move k
  const cache = useRef(new Map<string, PositionEval>());
  const [cacheVersion, setCacheVersion] = useState(0);

  const baseFen = line
    ? line.baseIndex === 0
      ? game.startFen
      : game.plies[line.baseIndex - 1].fenAfter
    : '';
  const fens = useMemo(
    () => (line ? [baseFen, ...line.plies.map((p) => p.fenAfter)] : []),
    [line, baseFen],
  );

  // The game analysis may already have the base position.
  const evals = useMemo(
    () =>
      fens.map((fen, i) =>
        i === 0 && line ? (gameEvals[line.baseIndex] ?? cache.current.get(fen)) : cache.current.get(fen),
      ),
    // cacheVersion: re-read the cache after each new evaluation
    [fens, gameEvals, line, cacheVersion],
  );

  // Evaluate missing positions, nearest to the selected one first.
  const missingKey = fens.filter((_, i) => !evals[i]).join('|');
  useEffect(() => {
    if (!missingKey) return;
    const controller = new AbortController();
    const order = fens
      .map((fen, i) => ({ fen, i }))
      .filter(({ i }) => !evals[i])
      .sort((a, b) => Math.abs(a.i - index) - Math.abs(b.i - index));
    (async () => {
      for (const { fen } of order) {
        if (cache.current.has(fen)) continue;
        const e = await evaluatePosition(getExploreEngine(), fen, EXPLORE_SEARCH, controller.signal);
        cache.current.set(fen, e);
        setCacheVersion((v) => v + 1);
      }
    })().catch((e: Error) => {
      if (e.name !== 'AbortError') console.error(e);
    });
    return () => controller.abort();
  }, [missingKey]);

  const moves: (MoveAnalysis | undefined)[] = useMemo(() => {
    if (!line) return [];
    const out: (MoveAnalysis | undefined)[] = [];
    line.plies.forEach((ply, i) => {
      const before = evals[i];
      const after = evals[i + 1];
      const prevPly = i === 0 ? game.plies[line.baseIndex - 1] : line.plies[i - 1];
      out.push(before && after ? classifyMove(ply, prevPly, before, after, out[i - 1], 'no') : undefined);
    });
    return out;
  }, [line, evals, game.plies]);

  /**
   * Try a move from the position on screen. Returns 'illegal', 'game' (it's the move
   * actually played next in the game, so just step forward) or 'variation'.
   */
  const play = useCallback(
    (gameIndex: number, from: string, to: string): 'illegal' | 'game' | 'variation' => {
      const inLine = line !== null;
      const fen = inLine ? fens[index] : gameIndex === 0 ? game.startFen : game.plies[gameIndex - 1].fenAfter;
      const chess = new Chess(fen);
      let m;
      try {
        m = chess.move({ from, to, promotion: 'q' });
      } catch {
        return 'illegal';
      }
      const next = game.plies[gameIndex];
      if (!inLine && next && next.from === from && next.to === to && next.san === m.san) return 'game';

      const kept = inLine ? line.plies.slice(0, index) : [];
      const ply: Ply = {
        ply: kept.length + 1,
        moveNumber: Number(m.before.split(' ')[5]),
        color: m.color,
        san: m.san,
        from: m.from,
        to: m.to,
        fenBefore: m.before,
        fenAfter: m.after,
      };
      setLine({ baseIndex: inLine ? line.baseIndex : gameIndex, plies: [...kept, ply] });
      setIndex(kept.length + 1);
      return 'variation';
    },
    [line, fens, index, game],
  );

  /**
   * Show a line of moves (e.g. one the coach wrote) as a variation branching off the game
   * after ply `baseIndex`, positioned after its move `upTo`. Moves that agree with the game
   * are skipped. Returns the game index the variation branches from, or the game position
   * to show when the moves up to `upTo` are the game's (`variation: false`).
   */
  const load = useCallback(
    (baseIndex: number, sans: string[], upTo: number): { index: number; variation: boolean } => {
      let base = baseIndex;
      let k = 0;
      while (k < sans.length && game.plies[base]?.san === sans[k]) {
        base++;
        k++;
      }
      if (upTo <= k) {
        setLine(null);
        setIndex(0);
        return { index: baseIndex + upTo, variation: false };
      }
      const chess = new Chess(base === 0 ? game.startFen : game.plies[base - 1].fenAfter);
      const plies: Ply[] = [];
      for (const san of sans.slice(k)) {
        let m;
        try {
          m = chess.move(san);
        } catch {
          break;
        }
        plies.push({
          ply: plies.length + 1,
          moveNumber: Number(m.before.split(' ')[5]),
          color: m.color,
          san: m.san,
          from: m.from,
          to: m.to,
          fenBefore: m.before,
          fenAfter: m.after,
        });
      }
      setLine({ baseIndex: base, plies });
      setIndex(Math.min(plies.length, upTo - k));
      return { index: base, variation: true };
    },
    [game],
  );

  const exit = useCallback(() => {
    setLine(null);
    setIndex(0);
  }, []);

  const go = useCallback(
    (i: number) => setIndex(Math.max(0, Math.min(line?.plies.length ?? 0, i))),
    [line],
  );

  return {
    active: line !== null,
    baseIndex: line?.baseIndex ?? 0,
    plies: line?.plies ?? [],
    fens,
    evals,
    moves,
    index,
    play,
    load,
    go,
    exit,
  };
}
