import { useEffect, useMemo, useState } from 'react';
import {
  archiveLabel,
  endReason,
  fetchArchives,
  fetchMonthGames,
  formatTimeControl,
  outcomeFor,
  TIME_CLASS_FR,
  userColor,
  type ChessComGame,
} from '../lib/chesscom';
import { loadSummaries, type AnalysisSummary } from '../lib/storage';

type TimeFilter = 'all' | 'rapid' | 'blitz' | 'bullet' | 'daily';
const FILTERS: TimeFilter[] = ['all', 'rapid', 'blitz', 'bullet', 'daily'];
const FILTER_LABEL: Record<TimeFilter, string> = { all: 'toutes', ...TIME_CLASS_FR };

type Props = {
  username: string;
  onUsernameChange: (u: string) => void;
  onSelect: (game: ChessComGame) => void;
  /** Changes when the saved-analysis badges should be reloaded. */
  refreshKey: number;
};

export function GamePicker({ username, onUsernameChange, onSelect, refreshKey }: Props) {
  const [saved, setSaved] = useState<Map<string, AnalysisSummary>>(new Map());

  useEffect(() => {
    loadSummaries().then(setSaved).catch(() => setSaved(new Map()));
  }, [refreshKey]);

  const [draft, setDraft] = useState(username);
  // Follow a username set from outside (the onboarding's last step).
  const [shownUsername, setShownUsername] = useState(username);
  if (username !== shownUsername) {
    setShownUsername(username);
    setDraft(username);
  }
  const [archives, setArchives] = useState<string[]>([]);
  const [month, setMonth] = useState<string>('');
  const [games, setGames] = useState<ChessComGame[]>([]);
  const [filter, setFilter] = useState<TimeFilter>('rapid');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load the list of months whenever the username changes.
  useEffect(() => {
    if (!username) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setArchives([]);
    setGames([]);
    fetchArchives(username)
      .then((list) => {
        if (cancelled) return;
        setArchives(list);
        setMonth(list[0] ?? '');
        if (!list.length) setLoading(false);
      })
      .catch((e: Error) => {
        if (cancelled) return;
        setError(e.message);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [username]);

  // Load games for the selected month.
  useEffect(() => {
    if (!month) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchMonthGames(month)
      .then((g) => !cancelled && setGames(g))
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [month]);

  const visible = useMemo(
    () => (filter === 'all' ? games : games.filter((g) => g.time_class === filter)),
    [games, filter],
  );

  return (
    <div className="picker">
      <form
        className="picker-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) onUsernameChange(draft.trim());
        }}
      >
        <label className="field">
          <span>Pseudo chess.com</span>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            placeholder="ton pseudo"
            autoFocus={!username}
          />
        </label>
        <button type="submit" className="btn">
          Charger
        </button>
        {archives.length > 0 && (
          <label className="field">
            <span>Mois</span>
            <select value={month} onChange={(e) => setMonth(e.target.value)}>
              {archives.map((a) => (
                <option key={a} value={a}>
                  {archiveLabel(a)}
                </option>
              ))}
            </select>
          </label>
        )}
      </form>

      {!username && <p className="msg">Entre ton pseudo chess.com pour voir tes parties.</p>}

      {username && (
        <div className="chips" role="tablist">
          {FILTERS.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              className={`chip ${filter === f ? 'chip-on' : ''}`}
              onClick={() => setFilter(f)}
            >
              {FILTER_LABEL[f][0].toUpperCase() + FILTER_LABEL[f].slice(1)}
              <span className="chip-count">
                {f === 'all' ? games.length : games.filter((g) => g.time_class === f).length}
              </span>
            </button>
          ))}
        </div>
      )}

      {error && <p className="msg msg-error">{error}</p>}
      {loading && <p className="msg">Chargement…</p>}
      {username && !loading && !error && visible.length === 0 && (
        <p className="msg">Aucune partie{filter === 'all' ? '' : ' ' + FILTER_LABEL[filter]} ce mois-ci.</p>
      )}

      <ul className="game-list">
        {visible.map((g) => {
          const color = userColor(g, username);
          const me = g[color];
          const opp = color === 'white' ? g.black : g.white;
          const outcome = outcomeFor(me);
          const summary = saved.get(g.uuid);
          const myAccuracy = summary?.accuracy?.[color];
          return (
            <li key={g.uuid}>
              <button className="game-row" onClick={() => onSelect(g)}>
                <span className={`result result-${outcome}`}>
                  {outcome === 'win' ? 'V' : outcome === 'loss' ? 'D' : 'N'}
                </span>
                <span className={`color-dot color-${color}`} title={`Tu jouais les ${color === 'white' ? 'Blancs' : 'Noirs'}`} />
                <span className="opp">
                  <strong>{opp.username}</strong> <span className="muted">({opp.rating})</span>
                </span>
                <span className="muted">{endReason(g)}</span>
                <span className="analyzed">
                  {summary?.complete && myAccuracy !== undefined ? (
                    <span
                      className="analyzed-tag"
                      title={`Ta précision · analyse ${summary.mode === 'quick' ? 'express' : 'approfondie'}`}
                    >
                      {myAccuracy.toFixed(1)}%{summary.mode === 'quick' && <span className="analyzed-mode"> E</span>}
                    </span>
                  ) : summary ? (
                    <span className="analyzed-tag analyzed-partial" title="Analyse commencée, pas terminée">
                      partielle
                    </span>
                  ) : null}
                </span>
                <span className="muted">{formatTimeControl(g.time_control)}</span>
                <span className="muted date">
                  {new Date(g.end_time * 1000).toLocaleDateString('fr-FR', {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
