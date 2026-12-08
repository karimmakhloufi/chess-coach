import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Dev only: the coach test bench, run from the console with  await __coachEval.run()
if (import.meta.env.DEV) {
  import('./lib/coach/evalRun').then((m) => {
    (window as unknown as { __coachEval: typeof m }).__coachEval = m;
  });
}
