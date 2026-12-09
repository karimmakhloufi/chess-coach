import { useSyncExternalStore, type ReactNode } from 'react';
import { ENGINE_LOAD_MS, MODES, type AnalysisMode } from '../lib/analysis';
import { ENGINE_INFO, getEngineLoad, subscribeEngineLoad, type EngineLoad } from '../lib/engine';

/** The analysis engine's loading state, re-rendering as it changes. */
export function useEngineLoad(): EngineLoad {
  return useSyncExternalStore(subscribeEngineLoad, getEngineLoad);
}

/** Time left before the engine can search, in ms: download left (at the current speed) + start-up. */
export function engineLoadMsLeft(load: EngineLoad): number {
  if (load.phase === 'ready') return 0;
  if (load.phase === 'downloading' && load.bytesPerSec > 0) {
    return ((load.total - load.loaded) / load.bytesPerSec) * 1000 + ENGINE_LOAD_MS;
  }
  return ENGINE_LOAD_MS;
}

const mb = (bytes: number) =>
  (bytes / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: bytes < 10485760 ? 1 : 0 });

function timeLeft(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  return s < 60 ? `encore environ ${s} s` : `encore environ ${Math.ceil(s / 60)} min`;
}

type Props = {
  mode: AnalysisMode;
  /** Positions analyzed so far, out of `total`. */
  done: number;
  total: number;
  /** One line and a thin bar, without the explanatory notes (in the coach panel). */
  compact?: boolean;
};

/**
 * Where a running analysis stands, so the wait makes sense: first Stockfish's download (size,
 * speed, time left) and start-up, then the positions analyzed.
 */
export function AnalysisStatus({ mode, done, total, compact }: Props) {
  const load = useEngineLoad();
  const downloading = load.phase === 'downloading';

  let text: ReactNode;
  let detail: string | null = null;
  let note: string;
  let percent: number | null; // null: indeterminate bar
  if (load.phase === 'ready') {
    text = compact
      ? `Analyse de la partie… ${done}/${total}`
      : `Analyse ${MODES[mode].label.toLowerCase()} avec ${ENGINE_INFO.name}${ENGINE_INFO.threads > 1 ? ` (${ENGINE_INFO.threads} cœurs)` : ''}… ${done}/${total}`;
    detail = timeLeft((total - done) * MODES[mode].movetime);
    note = 'La progression est enregistrée : tu peux partir et revenir plus tard.';
    percent = (done / total) * 100;
  } else if (downloading) {
    percent = load.total ? (load.loaded / load.total) * 100 : 0;
    text = (
      <>
        Téléchargement de Stockfish{compact ? '' : ", le moteur d'analyse"}… {Math.floor(percent)}&nbsp;%
      </>
    );
    const speed = load.bytesPerSec > 0 ? (load.total - load.loaded) / load.bytesPerSec : null;
    detail = compact
      ? speed !== null
        ? timeLeft(speed * 1000)
        : null
      : `${mb(load.loaded)} / ${mb(load.total)} Mo${speed !== null ? ` · ${mb(load.bytesPerSec)} Mo/s · ${timeLeft(speed * 1000)}` : ''}`;
    note = "Une seule fois : ton navigateur le garde ensuite en mémoire. L'analyse commence juste après.";
  } else {
    text = load.phase === 'starting' ? 'Démarrage de Stockfish…' : 'Préparation de Stockfish…';
    note = "L'analyse commence dans quelques secondes.";
    percent = null;
  }

  return (
    <div className={`progress${compact ? ' progress-compact' : ''}`} aria-live={compact ? undefined : 'polite'}>
      <div className="progress-text">
        {text}
        {detail && <span className="muted"> · {detail}</span>}
        {!compact && <div className="muted progress-note">{note}</div>}
      </div>
      <div className="progress-track">
        <div
          className={`progress-fill${percent === null ? ' progress-indeterminate' : ''}`}
          style={percent === null ? undefined : { width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
