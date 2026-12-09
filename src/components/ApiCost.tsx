import { useEffect, useState } from 'react';
import { USE_PROXY } from '../lib/coach/providers';

/** From netlify/edge-functions/cost.ts. */
type Cost = { usd: number; since: string; refreshedAt: string | null };

const date = (iso: string, time = false) =>
  new Date(iso).toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: time ? undefined : 'numeric',
    hour: time ? '2-digit' : undefined,
    minute: time ? '2-digit' : undefined,
  });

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
      {cost.refreshedAt && (
        <span title="Anthropic publie ces chiffres avec quelques heures de retard">
          {' '}· chiffres arrêtés au {date(cost.refreshedAt, true)}
        </span>
      )}
    </footer>
  );
}
