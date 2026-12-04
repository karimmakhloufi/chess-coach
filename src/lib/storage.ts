// Saved analyses, in the browser's IndexedDB (no backend).
// We store raw engine output only; ratings are recomputed from it on load, so changes
// to the rating rules apply to old games without re-running Stockfish.

import type { AnalysisMode, PositionEval } from './analysis';

export type StoredAnalysis = {
  /** chess.com game uuid */
  id: string;
  /** One entry per position (start + after each ply); null = not analyzed yet. */
  evals: (PositionEval | null)[];
  complete: boolean;
  /** Missing on records saved before modes existed: those were all deep (2 s/move). */
  mode?: AnalysisMode;
  engine: string;
  movetime: number;
  multiPv: number;
  updatedAt: number;
  /** Cached for the game list. */
  accuracy?: { white?: number; black?: number };
};

export type AnalysisSummary = Pick<StoredAnalysis, 'id' | 'complete' | 'accuracy' | 'mode'>;

export function modeOf(record: Pick<StoredAnalysis, 'mode' | 'movetime'>): AnalysisMode {
  return record.mode ?? (record.movetime >= 1000 ? 'deep' : 'quick');
}

const DB_NAME = 'chess-review';
const STORE = 'analyses';

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const store = (await db()).transaction(STORE, mode).objectStore(STORE);
  return new Promise((resolve, reject) => {
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function loadAnalysis(id: string): Promise<StoredAnalysis | undefined> {
  return run('readonly', (s) => s.get(id) as IDBRequest<StoredAnalysis | undefined>);
}

export async function saveAnalysis(record: StoredAnalysis): Promise<void> {
  await run('readwrite', (s) => s.put(record));
}

export async function deleteAnalysis(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id));
}

/** Lightweight info for every saved game, keyed by id (for badges in the game list). */
export async function loadSummaries(): Promise<Map<string, AnalysisSummary>> {
  const all = await run('readonly', (s) => s.getAll() as IDBRequest<StoredAnalysis[]>);
  return new Map(all.map((a) => [a.id, { id: a.id, complete: a.complete, accuracy: a.accuracy, mode: modeOf(a) }]));
}
