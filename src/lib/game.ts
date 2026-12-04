import { Chess, DEFAULT_POSITION } from 'chess.js';

export type Ply = {
  /** 1-based half-move index. */
  ply: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  /** Clock remaining after the move, e.g. "0:09:41.3" (chess.com PGNs include it). */
  clock?: string;
};

export type ParsedGame = {
  startFen: string;
  plies: Ply[];
  headers: Record<string, string>;
};

export function parseGame(pgn: string): ParsedGame {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const headers = chess.getHeaders() as Record<string, string>;
  const history = chess.history({ verbose: true });

  // chess.com writes exactly one {[%clk h:mm:ss]} comment after every move, in order.
  const movetext = pgn.replace(/^\[[^\n]*\]\s*$/gm, ''); // drop header lines
  const clocks = [...movetext.matchAll(/\[%clk\s+([\d:.]+)\]/g)].map((m) => m[1]);
  const useClocks = clocks.length === history.length;

  const startFen = history[0]?.before ?? headers.FEN ?? DEFAULT_POSITION;

  const plies: Ply[] = history.map((m, i) => ({
    ply: i + 1,
    moveNumber: Number(m.before.split(' ')[5]),
    color: m.color,
    san: m.san,
    from: m.from,
    to: m.to,
    fenBefore: m.before,
    fenAfter: m.after,
    clock: useClocks ? clocks[i] : undefined,
  }));

  return { startFen, plies, headers };
}

/** "0:09:41.3" -> "9:41" */
export function formatClock(clock: string | undefined): string {
  if (!clock) return '';
  const [h, m, s] = clock.split(':');
  const secs = Math.floor(Number(s)).toString().padStart(2, '0');
  return Number(h) > 0 ? `${Number(h)}:${m}:${secs}` : `${Number(m)}:${secs}`;
}
