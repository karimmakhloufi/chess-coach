// What the site's Claude API key has cost, shown in the page footer: the running total the coach
// proxy keeps (netlify/lib/usage.ts), plus what was spent before it started counting.
//
// Optional, in Netlify (Site configuration → Environment variables):
// - COST_START_USD: USD the key had already cost when counting began (Claude Console → Cost).
// - COST_SINCE: the date that earlier amount counts from (e.g. 2026-11-01), shown as the start.

import { readTotal } from '../lib/usage.ts';

declare const Netlify: { env: { get(name: string): string | undefined } };

/** How long the CDN reuses a total. */
const TTL_S = 60;

export type CostResponse = {
  /** Total cost in USD, at list price. */
  usd: number;
  /** ISO date the total counts from. */
  since: string;
};

export default async (): Promise<Response> => {
  try {
    const total = await readTotal();
    const start = Number(Netlify.env.get('COST_START_USD') ?? 0) || 0;
    const startDate = Date.parse(Netlify.env.get('COST_SINCE') ?? '');
    const since = !isNaN(startDate) ? new Date(startDate).toISOString() : (total?.since ?? new Date().toISOString());
    const body: CostResponse = { usd: start + (total?.usd ?? 0), since };
    return reply(JSON.stringify(body));
  } catch (e) {
    console.error('cost: reading the total failed', e);
    return reply(JSON.stringify({ error: 'unavailable', message: String(e) }), 502);
  }
};

function reply(body: string, status = 200): Response {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (status === 200) {
    headers['cache-control'] = `public, max-age=${TTL_S}`;
    headers['netlify-cdn-cache-control'] = `public, s-maxage=${TTL_S}, stale-while-revalidate=600`;
  }
  return new Response(body, { status, headers });
}

export const config = { path: '/api/cost', method: 'GET', cache: 'manual' };
