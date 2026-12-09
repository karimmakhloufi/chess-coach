import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Production only: Cloudflare Web Analytics, when VITE_CF_BEACON_TOKEN is set at build time.
// crossorigin is required: the page is cross-origin isolated (COEP require-corp); Cloudflare serves CORS.
const cfToken = import.meta.env.VITE_CF_BEACON_TOKEN;
if (import.meta.env.PROD && cfToken) {
  const s = document.createElement('script');
  s.defer = true;
  s.crossOrigin = 'anonymous';
  s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  s.dataset.cfBeacon = JSON.stringify({ token: cfToken });
  document.head.appendChild(s);
}

// Dev only: the coach test bench, run from the console with  await __coachEval.run()
if (import.meta.env.DEV) {
  import('./lib/coach/evalRun').then((m) => {
    (window as unknown as { __coachEval: typeof m }).__coachEval = m;
  });
}
