import { useEffect, useMemo, useState } from 'react';
import {
  archiveLabel,
  endReason,
  fetchArchives,
  fetchMonthGames,
  formatTimeControl,
  outcomeFor,
  userColor,
  type ChessComGame,
} from '../lib/chesscom';
import { loadSummaries, type AnalysisSummary } from '../lib/storage';

type TimeFilter = 'all' | 'rapid' | 'blitz' | 'bullet' | 'daily';
const FILTERS: TimeFilter[] = ['all', 'rapid', 'blitz', 'bullet', 'daily'];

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
          <span>Chess.com username</span>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
        </label>
        <button type="submit" className="btn">
          Load
        </button>
        {archives.length > 0 && (
          <label className="field">
            <span>Month</span>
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

      <div className="chips" role="tablist">
        {FILTERS.map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={filter === f}
            className={`chip ${filter === f ? 'chip-on' : ''}`}
            onClick={() => setFilter(f)}
          >
            {f[0].toUpperCase() + f.slice(1)}
            <span className="chip-count">
              {f === 'all' ? games.length : games.filter((g) => g.time_class === f).length}
            </span>
          </button>
        ))}
      </div>

      {error && <p className="msg msg-error">{error}</p>}
      {loading && <p className="msg">Loading…</p>}
      {!loading && !error && visible.length === 0 && (
        <p className="msg">No {filter === 'all' ? '' : filter + ' '}games this month.</p>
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
                  {outcome === 'win' ? 'W' : outcome === 'loss' ? 'L' : 'D'}
                </span>
                <span className={`color-dot color-${color}`} title={`You played ${color}`} />
                <span className="opp">
                  <strong>{opp.username}</strong> <span className="muted">({opp.rating})</span>
                </span>
                <span className="muted">{endReason(g)}</span>
                <span className="analyzed">
                  {summary?.complete && myAccuracy !== undefined ? (
                    <span
                      className="analyzed-tag"
                      title={`Your accuracy · ${summary.mode === 'quick' ? 'quick' : 'deep'} analysis`}
                    >
                      {myAccuracy.toFixed(1)}%{summary.mode === 'quick' && <span className="analyzed-mode"> Q</span>}
                    </span>
                  ) : summary ? (
                    <span className="analyzed-tag analyzed-partial" title="Analysis started, not finished">
                      partial
                    </span>
                  ) : null}
                </span>
                <span className="muted">{formatTimeControl(g.time_control)}</span>
                <span className="muted date">
                  {new Date(g.end_time * 1000).toLocaleDateString('en-US', {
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
