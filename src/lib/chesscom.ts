// Chess.com public API (no auth, CORS enabled): https://www.chess.com/news/view/published-data-api

const BASE = 'https://api.chess.com/pub/player';

export type ChessComPlayer = {
  username: string;
  rating: number;
  result: string; // "win", "checkmated", "resigned", "timeout", "agreed", "repetition", ...
};

export type ChessComGame = {
  uuid: string;
  url: string;
  pgn: string;
  time_control: string;
  time_class: 'bullet' | 'blitz' | 'rapid' | 'daily';
  end_time: number;
  rated: boolean;
  rules: string;
  white: ChessComPlayer;
  black: ChessComPlayer;
};

export type Outcome = 'win' | 'loss' | 'draw';

const DRAW_RESULTS = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (res.status === 404) throw new Error('Joueur introuvable sur chess.com');
  if (!res.ok) throw new Error(`chess.com a renvoyé l'erreur ${res.status}`);
  return res.json() as Promise<T>;
}

/** Monthly archive URLs, newest first. */
export async function fetchArchives(username: string): Promise<string[]> {
  const data = await getJson<{ archives: string[] }>(
    `${BASE}/${encodeURIComponent(username.trim().toLowerCase())}/games/archives`,
  );
  return [...data.archives].reverse();
}

/** Standard-chess games for one month, newest first. */
export async function fetchMonthGames(archiveUrl: string): Promise<ChessComGame[]> {
  const data = await getJson<{ games: ChessComGame[] }>(archiveUrl);
  return data.games
    .filter((g) => g.rules === 'chess' && g.pgn)
    .sort((a, b) => b.end_time - a.end_time);
}

export function archiveLabel(archiveUrl: string): string {
  const [year, month] = archiveUrl.split('/').slice(-2).map(Number);
  const label = new Date(year, month - 1, 1).toLocaleDateString('fr-FR', {
    month: 'long',
    year: 'numeric',
  });
  return label[0].toUpperCase() + label.slice(1);
}

export function userColor(game: ChessComGame, username: string): 'white' | 'black' {
  return game.white.username.toLowerCase() === username.trim().toLowerCase() ? 'white' : 'black';
}

export function outcomeFor(player: ChessComPlayer): Outcome {
  if (player.result === 'win') return 'win';
  return DRAW_RESULTS.has(player.result) ? 'draw' : 'loss';
}

/** French names of chess.com's time classes, for the interface. */
export const TIME_CLASS_FR: Record<ChessComGame['time_class'], string> = {
  rapid: 'rapide',
  blitz: 'blitz',
  bullet: 'bullet',
  daily: 'quotidienne',
};

const END_FR: Record<string, string> = {
  checkmated: 'échec et mat',
  resigned: 'abandon',
  timeout: 'dépassement de temps',
  abandoned: 'déconnexion',
  agreed: 'accord mutuel',
  repetition: 'répétition',
  stalemate: 'pat',
  insufficient: 'matériel insuffisant',
  '50move': 'règle des 50 coups',
  timevsinsufficient: 'temps contre matériel insuffisant',
};

/**
 * Human-readable reason the game ended, e.g. "échec et mat", "abandon". In French for the
 * interface; the coach's game context (sent to Claude) uses English.
 */
export function endReason(game: ChessComGame, lang: 'fr' | 'en' = 'fr'): string {
  const loser = game.white.result === 'win' ? game.black : game.white;
  if (lang === 'fr') return END_FR[loser.result] ?? loser.result;
  const map: Record<string, string> = {
    checkmated: 'checkmate',
    resigned: 'resignation',
    timeout: 'time',
    abandoned: 'abandonment',
    agreed: 'agreement',
    repetition: 'repetition',
    stalemate: 'stalemate',
    insufficient: 'insufficient material',
    '50move': '50-move rule',
    timevsinsufficient: 'time vs insufficient material',
  };
  return map[loser.result] ?? loser.result;
}

export function formatTimeControl(tc: string, lang: 'fr' | 'en' = 'fr'): string {
  if (tc.includes('/')) {
    const days = Number(tc.split('/')[1]) / 86400;
    if (lang === 'fr') return `${days} jour${days === 1 ? '' : 's'}`;
    return `${days} day${days === 1 ? '' : 's'}`;
  }
  const [base, inc] = tc.split('+').map(Number);
  const mins = base / 60;
  const baseStr = mins >= 1 ? `${mins}` : `${base}s`;
  return inc ? `${baseStr}|${inc}` : `${baseStr} min`;
}
