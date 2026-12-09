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
/**
 * Its exact size: the progress bar's total (the CDN sends it gzipped, without Content-Length),
 * and the check that a download or cached copy is complete. Update it with the version.
 */
const FULL_WASM_SIZE = 99_076_105;
const FULL_JS = '/stockfish/stockfish-19.js';
const FULL_ENGINE = `${FULL_JS}#${encodeURIComponent(FULL_WASM)}`;
const LITE = { url: '/stockfish/stockfish-19-lite-single.js', name: 'Stockfish 19 lite', threads: 1, hash: 32 };

/**
 * The wasm is kept in Cache Storage: browsers' HTTP caches often refuse a 99 MB file (Chrome
 * caps one entry at a fraction of its cache size), which re-downloaded it on every visit.
 */
const WASM_CACHE = 'stockfish-wasm';
/** The download is abandoned (lite engine instead) after this long without a byte. */
const DOWNLOAD_STALL_TIMEOUT = 30_000;
/** If the full engine hasn't answered this long after starting (compiling the wasm), use the lite one. */
const FULL_START_TIMEOUT = 120_000;

/**
 * Loading of the engines, for the UI: the full engine's wasm is ~99 MB, downloaded once and
 * then read from Cache Storage.
 * checking: looking in the cache · downloading: wasm on its way · starting: compiling and
 * answering the UCI handshake · ready: the analysis engine (`getEngine`) can search.
 */
export type EngineLoad =
  | { phase: 'idle' | 'checking' | 'starting' | 'ready' }
  | { phase: 'downloading'; loaded: number; total: number; bytesPerSec: number };

let load: EngineLoad = { phase: 'idle' };
const loadListeners = new Set<() => void>();
function setLoad(next: EngineLoad) {
  if (load.phase === 'ready') return;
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

let fullWasm: Promise<string | null> | null = null;
/**
 * The full engine's script URL, its wasm read from Cache Storage, or downloaded once (with
 * progress) and stored there. Shared by both engines. null if the CDN can't be reached.
 */
function loadFullEngine(): Promise<string | null> {
  fullWasm ??= (async () => {
    setLoad({ phase: 'checking' });
    if (typeof caches === 'undefined') return FULL_ENGINE; // insecure context: the worker fetches it
    try {
      const cache = await caches.open(WASM_CACHE);
      // Drop the wasm of earlier engine versions.
      for (const req of await cache.keys()) if (req.url !== FULL_WASM) void cache.delete(req);
      const cached = await (await cache.match(FULL_WASM))?.blob();
      const blob = cached?.size === FULL_WASM_SIZE ? cached : await download(cache);
      if (!blob) return null;
      const url = URL.createObjectURL(blob.slice(0, blob.size, 'application/wasm'));
      return `${FULL_JS}#${encodeURIComponent(url)}`;
    } catch (e) {
      // Cache Storage refused (quota, private browsing): let the worker fetch it as before.
      console.warn('Stockfish wasm cache unavailable:', e);
      return FULL_ENGINE;
    }
  })();
  return fullWasm;
}

/** Downloads the wasm into the cache, reporting progress. null if it fails or stalls. */
async function download(cache: Cache): Promise<Blob | null> {
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), DOWNLOAD_STALL_TIMEOUT);
  try {
    // Not through the HTTP cache: we keep our own copy, and it can hold a truncated one.
    const res = await fetch(FULL_WASM, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok || !res.body) return null;
    const total = FULL_WASM_SIZE;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    const start = Date.now();
    let loaded = 0;
    setLoad({ phase: 'downloading', loaded, total, bytesPerSec: 0 });
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), DOWNLOAD_STALL_TIMEOUT);
      chunks.push(value);
      loaded += value.byteLength;
      const secs = (Date.now() - start) / 1000;
      setLoad({ phase: 'downloading', loaded, total: Math.max(total, loaded), bytesPerSec: secs > 0.5 ? loaded / secs : 0 });
    }
    if (loaded !== FULL_WASM_SIZE) throw new Error(`incomplete: ${loaded} of ${FULL_WASM_SIZE} bytes`);
    const blob = new Blob(chunks as BlobPart[], { type: 'application/wasm' });
    await cache
      .put(FULL_WASM, new Response(blob, { headers: { 'content-type': 'application/wasm' } }))
      .catch((e) => console.warn('Stockfish wasm not cached:', e));
    return blob;
  } catch (e) {
    console.warn('Stockfish wasm download failed:', e);
    return null;
  } finally {
    clearTimeout(timer);
  }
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

  /** @param tracked its start sets `getEngineLoad` to ready (the analysis engine). */
  constructor(private tracked = false) {
    this.ready = this.start();
  }

  /** Starts the full engine, falling back to the lite one if its wasm cannot be loaded. */
  private async start() {
    if (ENGINE_INFO.url !== LITE.url) {
      const url = await loadFullEngine();
      if (!url) useLiteEngine('CDN unreachable');
      else {
        if (this.tracked) setLoad({ phase: 'starting' });
        this.spawn(url);
        const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), FULL_START_TIMEOUT));
        if ((await Promise.race([this.handshake(), timeout])) !== 'timeout') return this.loaded();
        this.worker.terminate();
        this.listeners.clear();
        useLiteEngine('no answer');
      }
    }
    if (this.tracked) setLoad({ phase: 'starting' });
    this.spawn(ENGINE_INFO.url);
    await this.handshake();
    this.loaded();
  }

  private loaded() {
    if (this.tracked) setLoad({ phase: 'ready' });
  }

  private spawn(url: string) {
    this.worker = new Worker(url);
    this.worker.onmessage = (e: MessageEvent<string>) => {
      for (const l of this.listeners) l(String(e.data));
    };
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
  explore ??= new Engine();
  return explore;
}

/** Whether the analysis engine is loaded (no load time left). */
export function engineReady(): boolean {
  return load.phase === 'ready';
}
