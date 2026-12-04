// Thin UCI wrapper around Stockfish running in a Web Worker.
// Searches are serialized: one position at a time.

/** Score from the side-to-move's point of view. Exactly one of cp / mate is set. */
export type Score = { cp?: number; mate?: number };

export type EngineLine = {
  score: Score;
  /** Principal variation in UCI notation, e.g. ["e2e4", "e7e5"]. */
  pv: string[];
  depth: number;
};

export type SearchOptions = {
  depth: number;
  /** Hard cap on search time in ms, whichever of depth/movetime comes first. */
  movetime?: number;
  multiPv?: number;
};

const FULL_ENGINE = '/stockfish/stockfish-19.js';
const LITE_ENGINE = '/stockfish/stockfish-19-lite-single.js';

/** Full multi-threaded engine when the page is cross-origin isolated, otherwise the lite one. */
export const ENGINE_INFO = (() => {
  const multi = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const cores = navigator.hardwareConcurrency || 4;
  return multi
    ? { url: FULL_ENGINE, name: 'Stockfish 19', threads: Math.max(1, Math.min(12, cores - 2)), hash: 256 }
    : { url: LITE_ENGINE, name: 'Stockfish 19 lite', threads: 1, hash: 32 };
})();

export class Engine {
  private worker: Worker;
  private listeners = new Set<(line: string) => void>();
  private ready: Promise<void>;
  private chain: Promise<unknown> = Promise.resolve();
  private multiPv = 1;

  constructor() {
    this.worker = new Worker(ENGINE_INFO.url);
    this.worker.onmessage = (e: MessageEvent<string>) => {
      for (const l of this.listeners) l(String(e.data));
    };
    this.ready = this.handshake();
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(predicate: (line: string) => boolean): Promise<string> {
    return new Promise((resolve) => {
      const fn = (line: string) => {
        if (predicate(line)) {
          this.listeners.delete(fn);
          resolve(line);
        }
      };
      this.listeners.add(fn);
    });
  }

  private async handshake() {
    const ok = this.waitFor((l) => l === 'uciok');
    this.send('uci');
    await ok;
    this.send(`setoption name Hash value ${ENGINE_INFO.hash}`);
    if (ENGINE_INFO.threads > 1) this.send(`setoption name Threads value ${ENGINE_INFO.threads}`);
    await this.isReady();
  }

  private isReady() {
    const ok = this.waitFor((l) => l === 'readyok');
    this.send('isready');
    return ok;
  }

  /** Clear the hash between unrelated games. */
  newGame(): Promise<void> {
    return this.enqueue(async () => {
      this.send('ucinewgame');
      await this.isReady();
    });
  }

  /** Analyze one position. Lines are sorted best-first. */
  analyze(fen: string, opts: SearchOptions, signal?: AbortSignal): Promise<EngineLine[]> {
    return this.enqueue(async () => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const multiPv = opts.multiPv ?? 1;
      if (multiPv !== this.multiPv) {
        this.send(`setoption name MultiPV value ${multiPv}`);
        this.multiPv = multiPv;
        await this.isReady();
      }

      const lines: EngineLine[] = [];
      const collect = (line: string) => {
        const parsed = parseInfo(line);
        if (parsed) lines[parsed.multipv - 1] = parsed.line;
      };
      this.listeners.add(collect);
      const done = this.waitFor((l) => l.startsWith('bestmove'));
      const onAbort = () => this.send('stop');
      signal?.addEventListener('abort', onAbort);

      this.send(`position fen ${fen}`);
      this.send(`go depth ${opts.depth}${opts.movetime ? ` movetime ${opts.movetime}` : ''}`);
      await done;

      this.listeners.delete(collect);
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      return lines.filter(Boolean);
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(() => this.ready).then(task);
    this.chain = run.catch(() => undefined);
    return run;
  }
}

function parseInfo(line: string): { multipv: number; line: EngineLine } | null {
  if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
  const tokens = line.split(' ');
  let depth = 0;
  let multipv = 1;
  const score: Score = {};
  let pv: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'depth') depth = Number(tokens[++i]);
    else if (t === 'multipv') multipv = Number(tokens[++i]);
    else if (t === 'score') {
      const kind = tokens[++i];
      const value = Number(tokens[++i]);
      if (kind === 'cp') score.cp = value;
      else if (kind === 'mate') score.mate = value;
      // Skip "lowerbound"/"upperbound" lines: they are not final scores.
      if (tokens[i + 1] === 'lowerbound' || tokens[i + 1] === 'upperbound') return null;
    } else if (t === 'pv') {
      pv = tokens.slice(i + 1);
      break;
    }
  }
  return { multipv, line: { score, pv, depth } };
}

let shared: Engine | null = null;
/** One engine for the whole app: loading the WASM takes a moment. */
export function getEngine(): Engine {
  shared ??= new Engine();
  return shared;
}

let explore: Engine | null = null;
/**
 * A second engine for trying your own moves, so it never waits behind a full-game
 * analysis that is still running.
 */
export function getExploreEngine(): Engine {
  explore ??= new Engine();
  return explore;
}

/** Whether the engine has already been started this session (no load time left). */
export function engineStarted(): boolean {
  return shared !== null;
}
