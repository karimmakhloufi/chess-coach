import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error plain JS module without types
import { claudeBridge } from './scripts/claude-bridge.mjs';

// The multi-threaded Stockfish build needs SharedArrayBuffer, which browsers only
// allow on cross-origin isolated pages.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [react(), claudeBridge()],
  server: { headers: isolation },
  preview: { headers: isolation },
});
