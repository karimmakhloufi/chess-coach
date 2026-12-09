// What the site's Claude API key has cost so far, shown in the page footer. Read from
// Anthropic's Usage and Cost Analytics API (beta), filtered on that key. Its data lags by a
// few hours (up to 24), so the total is cached here and on Netlify's CDN.
//
// Set in Netlify (Site configuration → Environment variables):
// - ANTHROPIC_ADMIN_KEY: an Admin API key (sk-ant-admin…, Claude Console → Settings → Admin keys).
//   It can manage the whole organization: it never leaves this function.
// - ANTHROPIC_API_KEY_ID: the ID (apikey_…) of the key in ANTHROPIC_API_KEY, from Console → API keys.
// - COST_SINCE (optional): count from this date (e.g. 2026-11-01); default the API's earliest.

import Anthropic from '@anthropic-ai/sdk';

declare const Netlify: { env: { get(name: string): string | undefined } };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The API serves nothing before this date, nor more than 365 days back, nor 31 days per request. */
const EARLIEST = Date.parse('2026-01-01T00:00:00Z');
const MAX_SPAN = 31 * DAY;
/** How long a total is reused, here and on the CDN. */
const TTL_S = 30 * 60;

export type CostResponse = {
  /** Total cost in USD, after discounts and before credits. */
  usd: number;
  /** ISO date the total counts from. */
  since: string;
  /** Usage after this time may be missing. */
  refreshedAt: string | null;
};

let cached: { at: number; body: string } | null = null;

const floorHour = (t: number) => Math.floor(t / HOUR) * HOUR;
const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');

export default async (): Promise<Response> => {
  if (cached && Date.now() - cached.at < TTL_S * 1000) return reply(cached.body);

  const adminKey = Netlify.env.get('ANTHROPIC_ADMIN_KEY');
  const keyId = Netlify.env.get('ANTHROPIC_API_KEY_ID');
  if (!adminKey || !keyId) return reply(JSON.stringify({ error: 'not configured' }), 503);

  const now = floorHour(Date.now());
  const since = floorHour(
    Math.max(EARLIEST, now - 364 * DAY, Date.parse(Netlify.env.get('COST_SINCE') ?? '') || EARLIEST),
  );
  const windows: [number, number][] = [];
  for (let start = since; start < now; start += MAX_SPAN) windows.push([start, Math.min(start + MAX_SPAN, now)]);

  try {
    const client = new Anthropic({ apiKey: adminKey });
    // No group_by: each window comes back as a single row for the whole range.
    const pages = await Promise.all(
      windows.map(([start, end]) =>
        client.beta.organization.analytics.cost.list({
          starting_at: iso(start),
          ending_at: iso(end),
          api_key_ids: [keyId],
        }),
      ),
    );
    const cents = pages.flatMap((p) => p.data).reduce((sum, row) => sum + Number(row.cost.amount), 0);
    const refreshed = pages.map((p) => p.data_refreshed_at).filter((d): d is string => !!d).sort().at(-1) ?? null;
    const body: CostResponse = { usd: cents / 100, since: iso(since), refreshedAt: refreshed };
    cached = { at: Date.now(), body: JSON.stringify(body) };
    return reply(cached.body);
  } catch (e) {
    console.error('cost report failed', e);
    // The API's status and message say what to fix (key type, ID, dates) and hold no secret.
    const detail = e instanceof Anthropic.APIError ? { status: e.status, message: e.message } : { message: String(e) };
    return reply(JSON.stringify({ error: 'unavailable', ...detail }), 502);
  }
};

function reply(body: string, status = 200): Response {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (status === 200) {
    headers['cache-control'] = 'public, max-age=300';
    headers['netlify-cdn-cache-control'] = `public, s-maxage=${TTL_S}, stale-while-revalidate=3600`;
  }
  return new Response(body, { status, headers });
}

export const config = { path: '/api/cost', method: 'GET', cache: 'manual' };
