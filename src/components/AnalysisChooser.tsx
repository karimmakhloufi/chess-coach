import { useEffect, useRef } from 'react';
import { ENGINE_LOAD_MS, MODES, type AnalysisMode } from '../lib/analysis';
import { engineStarted } from '../lib/engine';

const LAST_MODE_KEY = 'chess-review:last-mode';

type Props = {
  /** Number of positions to analyze (plies + 1). */
  positions: number;
  /** Shown under the title, e.g. "You vs. Hemadri-IQ · 66 moves". */
  subtitle: string;
  onChoose: (mode: AnalysisMode) => void;
  /** Present when a saved analysis exists (Re-analyze): close and keep it. */
  onCancel?: () => void;
  /** Leave the game (the overlay hides the page's own back button). */
  onBack: () => void;
};

const DETAILS: Record<AnalysisMode, { summary: string; points: string[] }> = {
  quick: {
    summary: 'A fast first look at the game.',
    points: [
      'Stockfish thinks 0.3 seconds per move.',
      'Reliably catches clear blunders and mistakes.',
      'Close calls (excellent vs. good, inaccuracies) and Great / Brilliant / Miss are less reliable and can change between runs.',
    ],
  },
  deep: {
    summary: 'A thorough review, best for games you want to study.',
    points: [
      'Stockfish thinks 2 seconds per move: about 7× more positions searched.',
      'More trustworthy ratings, including Great / Brilliant / Miss.',
      'Finds tactics that are several moves deep, so the best-move suggestions are more accurate.',
    ],
  },
};

function estimate(positions: number, mode: AnalysisMode): string {
  const ms = positions * MODES[mode].movetime + (engineStarted() ? 0 : ENGINE_LOAD_MS);
  const secs = ms / 1000;
  if (secs < 60) return `about ${Math.max(5, Math.round(secs / 5) * 5)} sec`;
  return `about ${Math.round(secs / 60)} min`;
}

/**
 * Full-window overlay (covering the board) that asks how to analyze the game
 * before the engine starts.
 */
export function AnalysisChooser({ positions, subtitle, onChoose, onCancel, onBack }: Props) {
  const last = localStorage.getItem(LAST_MODE_KEY) as AnalysisMode | null;
  const firstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') (onCancel ?? onBack)();
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; // no scrolling behind the overlay
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onCancel, onBack]);

  const choose = (mode: AnalysisMode) => {
    localStorage.setItem(LAST_MODE_KEY, mode);
    onChoose(mode);
  };

  return (
    <div className="chooser-overlay" role="dialog" aria-modal="true" aria-labelledby="chooser-title">
      <div className="chooser">
        <div className="chooser-top">
          <h2 id="chooser-title">How should Stockfish analyze this game?</h2>
          <p className="muted">{subtitle}</p>
        </div>
        <div className="chooser-options">
          {(['quick', 'deep'] as const).map((mode, i) => (
            <button
              key={mode}
              ref={i === 0 ? firstRef : undefined}
              className="chooser-option"
              onClick={() => choose(mode)}
            >
              <span className="chooser-head">
                <strong>{MODES[mode].label} analysis</strong>
                <span className="chooser-time">{estimate(positions, mode)}</span>
              </span>
              <span className="chooser-summary">
                {DETAILS[mode].summary}
                {last === mode && <span className="chooser-last"> · last used</span>}
              </span>
              <ul>
                {DETAILS[mode].points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <span className="chooser-cta">Start {MODES[mode].label.toLowerCase()} analysis →</span>
            </button>
          ))}
        </div>
        <p className="chooser-foot muted">
          Both use the same engine (Stockfish 19) and are saved, so you only analyze a game once. You
          can switch later with “Re-analyze”.
        </p>
        <div className="chooser-actions">
          {onCancel ? (
            <button className="btn" onClick={onCancel}>
              Cancel, keep the saved analysis
            </button>
          ) : (
            <button className="btn btn-ghost" onClick={onBack}>
              ← Back to games
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
