import { useSyncExternalStore } from 'react';
import { ENGINE_LOAD_MS } from '../lib/analysis';
import { getEngineLoad, subscribeEngineLoad, type EngineLoad } from '../lib/engine';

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

const mb = (bytes: number) => (bytes / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: bytes < 10485760 ? 1 : 0 });

function secondsText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
}

/**
 * Shown before an analysis while Stockfish loads, so the wait makes sense: the download
 * (with size, speed and time left), then the start-up. Nothing once the engine is ready.
 */
export function EngineDownload() {
  const load = useEngineLoad();
  if (load.phase === 'ready') return null;

  const downloading = load.phase === 'downloading';
  const percent = downloading && load.total ? (load.loaded / load.total) * 100 : 0;
  return (
    <div className="progress" aria-live="polite">
      <div className="progress-text">
        {downloading ? (
          <>
            Téléchargement de Stockfish, le moteur d'analyse… {Math.floor(percent)}&nbsp;%
            <span className="muted">
              {' '}
              · {mb(load.loaded)} / {mb(load.total)} Mo
              {load.bytesPerSec > 0 && ` · ${mb(load.bytesPerSec)} Mo/s · encore ${secondsText(((load.total - load.loaded) / load.bytesPerSec) * 1000)}`}
            </span>
          </>
        ) : load.phase === 'starting' ? (
          "Démarrage de Stockfish, le moteur d'analyse…"
        ) : (
          "Préparation de Stockfish, le moteur d'analyse…"
        )}
        <div className="muted progress-note">
          {downloading
            ? "Une seule fois : ton navigateur le garde ensuite en mémoire. L'analyse commence juste après."
            : "L'analyse commence dans quelques secondes."}
        </div>
      </div>
      <div className="progress-track">
        <div
          className={`progress-fill${downloading ? '' : ' progress-indeterminate'}`}
          style={{ width: downloading ? `${percent}%` : undefined }}
        />
      </div>
    </div>
  );
}
