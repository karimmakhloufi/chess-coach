import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The multi-threaded Stockfish build needs SharedArrayBuffer, which browsers only
// allow on cross-origin isolated pages.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [react()],
  server: { headers: isolation },
  preview: { headers: isolation },
});
