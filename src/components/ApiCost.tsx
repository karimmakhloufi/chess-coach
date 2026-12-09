import { useEffect, useState } from 'react';
import { USE_PROXY } from '../lib/coach/providers';

/** From netlify/edge-functions/cost.ts. */
type Cost = { usd: number; since: string };

const date = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

/** What the site's Claude API key has cost so far (production only: the total comes from the site's backend). */
export function ApiCost() {
  const [cost, setCost] = useState<Cost | null>(null);

  useEffect(() => {
    if (!USE_PROXY) return;
    fetch('/api/cost')
      .then((r) => (r.ok ? r.json() : null))
      .then((c: Cost | null) => c && typeof c.usd === 'number' && setCost(c))
      .catch(() => {});
  }, []);

  if (!cost) return null;
  const usd = cost.usd.toLocaleString('fr-FR', { style: 'currency', currency: 'USD' });
  return (
    <footer className="api-cost muted">
      Coût du coach (API Claude) depuis le {date(cost.since)} : <strong>{usd}</strong>
    </footer>
  );
}
