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

// The full engine's 99 MB .wasm comes from a CDN (too big and costly to host ourselves);
// unpkg sends the CORS + Cross-Origin-Resource-Policy headers COEP requires. The .js must
// stay same-origin (workers can't load cross-origin scripts); it reads the wasm URL from
// its #hash and passes it on to its thread workers. Keep the version in step with the
// exact "stockfish" version pinned in package.json.
const FULL_WASM = 'https://unpkg.com/stockfish@19.0.1/bin/stockfish-19.wasm';
const FULL_ENGINE = `/stockfish/stockfish-19.js#${encodeURIComponent(FULL_WASM)}`;
const LITE = { url: '/stockfish/stockfish-19-lite-single.js', name: 'Stockfish 19 lite', threads: 1, hash: 32 };

/**
 * If the full engine shows no sign of life for this long (no download progress, no answer),
 * use the lite one: the CDN is down or stalled. A failed wasm download is silent: the worker
 * raises no error, it just never answers. Measured from the last progress, so a slow but
 * moving download is never cut off.
 */
const FULL_STALL_TIMEOUT = 120_000;

/**
 * Loading of the analysis engine (`getEngine`), for the UI: the full engine's wasm is ~99 MB,
 * downloaded once and then served by the browser cache.
 * checking: is the CDN reachable · downloading: wasm on its way · starting: compiling and
 * answering the UCI handshake · ready: searches can run.
 */
export type EngineLoad =
  | { phase: 'idle' | 'checking' | 'starting' | 'ready' }
  | { phase: 'downloading'; loaded: number; total: number; bytesPerSec: number };

let load: EngineLoad = { phase: 'idle' };
const loadListeners = new Set<() => void>();
function setLoad(next: EngineLoad) {
  load = next;
  for (const l of loadListeners) l();
}
export function getEngineLoad(): EngineLoad {
  return load;
}
export function subscribeEngineLoad(listener: () => void): () => void {
  loadListeners.add(listener);
  return () => loadListeners.delete(listener);
}

/** The worker's own download progress messages (stockfish.js, through a MessagePort). */
type WasmProgress = { percent: number; loaded: number; total: number; speedBytesPerSec: number };

/**
 * Full multi-threaded engine when the page is cross-origin isolated, otherwise the lite one.
 * Switched to the lite one in place if the full engine cannot be loaded.
 */
export const ENGINE_INFO = (() => {
  const multi = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const cores = navigator.hardwareConcurrency || 4;
  return multi
    ? { url: FULL_ENGINE, name: 'Stockfish 19', threads: Math.max(1, Math.min(12, cores - 2)), hash: 256 }
    : { ...LITE };
})();

/** Checked once for all engines: is the CDN serving the full engine's wasm? */
let fullReachable: Promise<boolean> | null = null;
function checkFullReachable(): Promise<boolean> {
  fullReachable ??= fetch(FULL_WASM, { method: 'HEAD', signal: AbortSignal.timeout(15_000) })
    .then((r) => r.ok)
    .catch(() => false);
  return fullReachable;
}

function useLiteEngine(reason: string) {
  if (ENGINE_INFO.url === LITE.url) return;
  console.warn(`Full Stockfish unavailable (${reason}), using the lite engine.`);
  Object.assign(ENGINE_INFO, LITE);
}

export class Engine {
  private worker!: Worker;
  private listeners = new Set<(line: string) => void>();
  private ready: Promise<void>;
  private chain: Promise<unknown> = Promise.resolve();
  private multiPv = 1;
  /** Last download progress or engine output, for the stall timeout. */
  private lastSign = Date.now();

  /**
   * @param tracked reports its loading through `getEngineLoad` (the analysis engine).
   * @param after an engine to let finish loading first, so the wasm comes from the browser
   *   cache instead of a second parallel download.
   */
  constructor(
    private tracked = false,
    after?: Engine,
  ) {
    this.ready = (after ? after.ready.catch(() => undefined) : Promise.resolve()).then(() => this.start());
  }

  /** Starts the full engine, falling back to the lite one if its wasm cannot be loaded. */
  private async start() {
    if (ENGINE_INFO.url !== LITE.url) {
      if (this.tracked) setLoad({ phase: 'checking' });
      if (!(await checkFullReachable())) useLiteEngine('CDN unreachable');
      else {
        this.spawn(ENGINE_INFO.url);
        if ((await Promise.race([this.handshake(), this.stalled()])) !== 'stalled') return this.loaded();
        this.worker.terminate();
        this.listeners.clear();
        useLiteEngine('no answer');
      }
    }
    this.spawn(ENGINE_INFO.url);
    await this.handshake();
    this.loaded();
  }

  private loaded() {
    if (this.tracked) setLoad({ phase: 'ready' });
  }

  /** Resolves once the engine has shown no sign of life for FULL_STALL_TIMEOUT. */
  private stalled(): Promise<'stalled'> {
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        if (Date.now() - this.lastSign < FULL_STALL_TIMEOUT) return;
        clearInterval(timer);
        resolve('stalled');
      }, 1000);
      const stop = () => clearInterval(timer);
      this.ready.then(stop, stop);
    });
  }

  private spawn(url: string) {
    this.lastSign = Date.now();
    this.worker = new Worker(url);
    this.worker.onmessage = (e: MessageEvent<string>) => {
      this.lastSign = Date.now();
      const line = String(e.data);
      if (line === 'info WillOutputEngineDownloadProgress') this.listenToDownload();
      for (const l of this.listeners) l(line);
    };
    // stockfish.js reports its wasm download on a MessagePort if asked before it loads.
    if (this.tracked) {
      setLoad({ phase: 'starting' });
      this.send('setoption name CanOutputEngineDownloadProgress');
    }
  }

  private listenToDownload() {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e: MessageEvent<WasmProgress>) => {
      this.lastSign = Date.now();
      const { percent, loaded, total, speedBytesPerSec } = e.data;
      if (load.phase === 'ready') return;
      setLoad(
        percent >= 1
          ? { phase: 'starting' }
          : { phase: 'downloading', loaded, total, bytesPerSec: speedBytesPerSec },
      );
    };
    this.worker.postMessage({ progressPort: channel.port2 }, [channel.port2]);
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
/**
 * One engine for the whole app: loading the WASM takes a moment. Called early (onboarding)
 * to start the download before the first analysis.
 */
export function getEngine(): Engine {
  shared ??= new Engine(true);
  return shared;
}

let explore: Engine | null = null;
/**
 * A second engine for trying your own moves, so it never waits behind a full-game
 * analysis that is still running.
 */
export function getExploreEngine(): Engine {
  explore ??= new Engine(false, getEngine());
  return explore;
}

/** Whether the analysis engine is loaded (no load time left). */
export function engineReady(): boolean {
  return load.phase === 'ready';
}
