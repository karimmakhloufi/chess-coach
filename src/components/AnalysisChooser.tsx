import { useEffect, useRef } from 'react';
import { MODES, type AnalysisMode } from '../lib/analysis';
import { getEngineLoad } from '../lib/engine';
import { engineLoadMsLeft } from './AnalysisStatus';
import { track } from '../lib/stats';

const LAST_MODE_KEY = 'chess-review:last-mode';

type Props = {
  /** Number of positions to analyze (plies + 1). */
  positions: number;
  /** Shown under the title, e.g. "toi contre Hemadri-IQ · 66 coups". */
  subtitle: string;
  onChoose: (mode: AnalysisMode) => void;
  /** Present when a saved analysis exists (Re-analyze): close and keep it. */
  onCancel?: () => void;
  /** Leave the game (the overlay hides the page's own back button). */
  onBack: () => void;
};

const DETAILS: Record<AnalysisMode, { summary: string; points: string[] }> = {
  quick: {
    summary: "Un premier coup d'œil rapide sur la partie.",
    points: [
      'Stockfish réfléchit 0,3 seconde par coup.',
      'Repère de façon fiable les gaffes et les erreurs nettes.',
      "Les cas limites (excellent ou bon, imprécisions) et Très bon coup / Brillant / Occasion manquée sont moins fiables et peuvent changer d'une analyse à l'autre.",
    ],
  },
  deep: {
    summary: 'Une analyse complète, idéale pour les parties que tu veux étudier.',
    points: [
      'Stockfish réfléchit 2 secondes par coup : environ 7× plus de positions examinées.',
      'Des classements plus fiables, y compris Très bon coup / Brillant / Occasion manquée.',
      'Trouve les tactiques profondes de plusieurs coups : les meilleurs coups suggérés sont plus justes.',
    ],
  },
};

function estimate(positions: number, mode: AnalysisMode): string {
  const ms = positions * MODES[mode].movetime + engineLoadMsLeft(getEngineLoad());
  const secs = ms / 1000;
  if (secs < 60) return `environ ${Math.max(5, Math.round(secs / 5) * 5)} s`;
  return `environ ${Math.round(secs / 60)} min`;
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
    track(mode === 'quick' ? 'analyse-quick' : 'analyse-deep');
    onChoose(mode);
  };

  return (
    <div className="chooser-overlay" role="dialog" aria-modal="true" aria-labelledby="chooser-title">
      <div className="chooser">
        <div className="chooser-top">
          <h2 id="chooser-title">Comment Stockfish doit-il analyser cette partie ?</h2>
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
                <strong>Analyse {MODES[mode].label.toLowerCase()}</strong>
                <span className="chooser-time">{estimate(positions, mode)}</span>
              </span>
              <span className="chooser-summary">
                {DETAILS[mode].summary}
                {last === mode && <span className="chooser-last"> · dernier choix</span>}
              </span>
              <ul>
                {DETAILS[mode].points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <span className="chooser-cta">Lancer l'analyse {MODES[mode].label.toLowerCase()} →</span>
            </button>
          ))}
        </div>
        <p className="chooser-foot muted">
          Les deux utilisent le même moteur (Stockfish 19) et sont enregistrées : tu n'analyses une partie
          qu'une fois. Tu peux changer plus tard avec « Réanalyser ».
        </p>
        <div className="chooser-actions">
          {onCancel ? (
            <button className="btn" onClick={onCancel}>
              Annuler, garder l'analyse enregistrée
            </button>
          ) : (
            <button className="btn btn-ghost" onClick={onBack}>
              ← Retour aux parties
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
