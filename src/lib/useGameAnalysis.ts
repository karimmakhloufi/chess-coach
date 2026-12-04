import { useCallback, useEffect, useState } from 'react';
import {
  analyzeGame,
  classifyGame,
  MODES,
  type AnalysisMode,
  type GameAnalysis,
  type PositionEval,
} from './analysis';
import { ENGINE_INFO, getEngine } from './engine';
import type { ParsedGame } from './game';
import { deleteAnalysis, loadAnalysis, modeOf, saveAnalysis, type StoredAnalysis } from './storage';

/**
 * loading: reading storage · choose: waiting for the user to pick quick/deep ·
 * running: engine at work · done: complete analysis on screen
 */
export type Phase = 'loading' | 'choose' | 'running' | 'done';

type State = {
  phase: Phase;
  analysis: GameAnalysis;
  done: number;
  total: number;
  mode?: AnalysisMode;
  /** Set when a complete analysis is on screen. */
  saved?: { engine: string; mode: AnalysisMode; updatedAt: number };
  /** In 'choose' after "Re-analyze": a saved analysis exists, so the choice can be cancelled. */
  canCancel?: boolean;
  error?: string;
};

type RunRequest = { mode: AnalysisMode; fresh: boolean; key: number };

/**
 * Loads a saved analysis, resumes a partial one in its original mode, or asks the user
 * to pick a mode for a new one. Progress is saved after every position.
 */
export function useGameAnalysis(id: string, game: ParsedGame) {
  const total = game.plies.length + 1;
  const [request, setRequest] = useState<RunRequest | null>(null);
  const [state, setState] = useState<State>(() => ({
    phase: 'loading',
    analysis: classifyGame(game, []),
    done: 0,
    total,
  }));

  // 1. Look in storage when the game opens.
  useEffect(() => {
    let cancelled = false;
    loadAnalysis(id)
      .then((stored) => {
        if (cancelled) return;
        if (stored?.complete) {
          setState(doneState(game, stored, total));
        } else if (stored) {
          setRequest({ mode: modeOf(stored), fresh: false, key: Date.now() }); // resume
        } else {
          setState((s) => ({ ...s, phase: 'choose' }));
        }
      })
      .catch(() => !cancelled && setState((s) => ({ ...s, phase: 'choose' })));
    return () => {
      cancelled = true;
    };
  }, [id, game, total]);

  // 2. Run (or resume) the engine when requested.
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { mode } = request;

    (async () => {
      if (request.fresh) await deleteAnalysis(id);
      const stored = await loadAnalysis(id);
      if (signal.aborted) return;
      const initial = (stored?.evals ?? []).map((e) => e ?? undefined);
      setState({
        phase: 'running',
        mode,
        analysis: classifyGame(game, initial),
        done: initial.filter(Boolean).length,
        total,
      });

      const record = (evals: (PositionEval | undefined)[], a: GameAnalysis, complete: boolean) =>
        ({
          id,
          evals: evals.map((e) => e ?? null),
          complete,
          mode,
          engine: ENGINE_INFO.name,
          movetime: MODES[mode].movetime,
          multiPv: MODES[mode].multiPv,
          updatedAt: Date.now(),
          accuracy: complete ? a.accuracy : undefined,
        }) satisfies StoredAnalysis;

      const result = await analyzeGame(
        getEngine(),
        game,
        mode,
        (a, done) => {
          if (signal.aborted) return;
          setState({ phase: 'running', mode, analysis: a, done, total });
          void saveAnalysis(record(a.evals, a, false));
        },
        signal,
        initial,
      );
      const final = record(result.evals, result, true);
      await saveAnalysis(final);
      if (!signal.aborted) setState(doneState(game, final, total));
    })().catch((e: Error) => {
      if (e.name === 'AbortError') return;
      setState((s) => ({ ...s, error: e.message }));
    });

    return () => controller.abort();
  }, [request, id, game, total]);

  /** Start a new analysis in the chosen mode (replaces any saved one). */
  const start = useCallback((mode: AnalysisMode) => {
    setRequest({ mode, fresh: true, key: Date.now() });
  }, []);

  /** Show the quick/deep choice again; the saved analysis stays until a mode is picked. */
  const reanalyze = useCallback(() => {
    setState((s) => ({ ...s, phase: 'choose', canCancel: true }));
  }, []);

  const cancelChoice = useCallback(() => {
    setState((s) => ({ ...s, phase: 'done', canCancel: false }));
  }, []);

  return { ...state, start, reanalyze, cancelChoice };
}

function doneState(game: ParsedGame, stored: StoredAnalysis, total: number): State {
  const evals = stored.evals.map((e) => e ?? undefined);
  return {
    phase: 'done',
    analysis: classifyGame(game, evals),
    done: total,
    total,
    mode: modeOf(stored),
    saved: { engine: stored.engine, mode: modeOf(stored), updatedAt: stored.updatedAt },
  };
}
