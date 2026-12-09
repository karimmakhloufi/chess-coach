/**
 * Usage statistics: GoatCounter (https://chessia.goatcounter.com), production only.
 * No cookies, no personal data: a page view on load, plus the named events below.
 * count.js is served from our own origin (public/count.js, a copy of https://gc.zgo.at/count.js)
 * because the page is cross-origin isolated (COEP), which would block a third-party script;
 * the hits themselves go out with navigator.sendBeacon, which COEP doesn't block.
 * Visiting the site with #toggle-goatcounter stops counting your own visits in that browser.
 */
const ENDPOINT = 'https://chessia.goatcounter.com/count';

export type StatEvent =
  | 'onboarding-termine'
  | 'onboarding-passe'
  | 'partie-ouverte'
  | 'analyse-quick'
  | 'analyse-deep'
  | 'coach-question'
  | 'coach-explain'
  | 'coach-better'
  | 'dictee'
  | 'commentaire-envoye';

interface GoatCounter {
  count: (vars: { path: string; title?: string; event?: boolean }) => void;
}

export function startStats(): void {
  if (!import.meta.env.PROD) return;
  const s = document.createElement('script');
  s.async = true;
  s.src = '/count.js';
  s.dataset.goatcounter = ENDPOINT;
  document.head.appendChild(s);
}

export function track(event: StatEvent): void {
  if (!import.meta.env.PROD) return;
  const gc = (window as unknown as { goatcounter?: Partial<GoatCounter> }).goatcounter;
  gc?.count?.({ path: event, title: event, event: true });
}
