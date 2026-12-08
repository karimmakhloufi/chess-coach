// Copies the Stockfish builds into public/ so the browser can load them as Web Workers:
// the full multi-threaded engine (deep analysis) and the lite single-threaded one (fallback).
// The full engine's 99 MB .wasm is not copied: it is loaded from a CDN (see src/lib/engine.ts).
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'stockfish', 'bin');
const dest = join(root, 'public', 'stockfish');
mkdirSync(dest, { recursive: true });
for (const f of [
  'stockfish-19.js',
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
]) {
  copyFileSync(join(src, f), join(dest, f));
}
// Remove a full-engine wasm left by older installs so it never ends up in dist/.
rmSync(join(dest, 'stockfish-19.wasm'), { force: true });
console.log('Stockfish copied to public/stockfish');
