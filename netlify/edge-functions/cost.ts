// What the site's Claude API key has cost so far, shown in the page footer. Read from
// Anthropic's Usage and Cost Analytics API (beta), filtered on that key. Organizations that API
// isn't open to yet (it answers 404) get an estimate from the legacy usage report's token counts
// instead. The data lags by hours (up to 24), so the total is cached here and on Netlify's CDN.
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

type Total = { cents: number; refreshedAt: string | null };

/** An HTTP error from the legacy report, which the SDK doesn't cover. */
class ReportError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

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

  try {
    let total: Total;
    try {
      total = await analyticsTotal(adminKey, keyId, since, now);
    } catch (e) {
      if (!(e instanceof Anthropic.NotFoundError)) throw e;
      total = await legacyTotal(adminKey, keyId, since, now);
    }
    const body: CostResponse = { usd: total.cents / 100, since: iso(since), refreshedAt: total.refreshedAt };
    cached = { at: Date.now(), body: JSON.stringify(body) };
    return reply(cached.body);
  } catch (e) {
    console.error('cost report failed', e);
    // The API's status and message say what to fix (key type, ID, dates) and hold no secret.
    const detail =
      e instanceof Anthropic.APIError || e instanceof ReportError
        ? { status: e.status, message: e.message }
        : { message: String(e) };
    return reply(JSON.stringify({ error: 'unavailable', ...detail }), 502);
  }
};

/** [start, end) ranges of at most 31 days, the most either report takes per request. */
function windows(since: number, now: number): [number, number][] {
  const out: [number, number][] = [];
  for (let start = since; start < now; start += MAX_SPAN) out.push([start, Math.min(start + MAX_SPAN, now)]);
  return out;
}

/** Usage and Cost Analytics API (beta): the key's cost, as billed. */
async function analyticsTotal(adminKey: string, keyId: string, since: number, now: number): Promise<Total> {
  const client = new Anthropic({ apiKey: adminKey });
  // No group_by: each window comes back as a single row for the whole range.
  const pages = await Promise.all(
    windows(since, now).map(([start, end]) =>
      client.beta.organization.analytics.cost.list({
        starting_at: iso(start),
        ending_at: iso(end),
        api_key_ids: [keyId],
      }),
    ),
  );
  const cents = pages.flatMap((p) => p.data).reduce((sum, row) => sum + Number(row.cost.amount), 0);
  const refreshedAt = pages.map((p) => p.data_refreshed_at).filter((d): d is string => !!d).sort().at(-1) ?? null;
  return { cents, refreshedAt };
}

/**
 * USD per million tokens, for the legacy usage report, which counts tokens but not dollars (the
 * legacy cost report can't filter on an API key). Cache writes cost 1.25× input (5 min) or 2× (1 h).
 * The coach proxy only allows Sonnet 5.5; a model missing here is priced as Sonnet 5.5 and logged.
 */
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
};
const DEFAULT_PRICE = PRICES['claude-sonnet-5-5'];

type UsageResult = {
  model: string | null;
  uncached_input_tokens: number;
  cache_read_input_tokens: number;
  cache_creation: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number } | null;
  output_tokens: number;
};
type UsagePage = {
  data: { starting_at: string; ending_at: string; results: UsageResult[] }[];
  has_more: boolean;
  next_page: string | null;
};

/** Legacy Admin API usage report (raw HTTP: not in the SDK), daily buckets, priced with PRICES. */
async function legacyTotal(adminKey: string, keyId: string, since: number, now: number): Promise<Total> {
  // Daily buckets: start and stop at UTC midnight (the current day only shows once it ends).
  const start = Math.floor(since / DAY) * DAY;
  const end = Math.floor(now / DAY) * DAY;
  let cents = 0;
  let refreshedAt: string | null = null;
  for (const [from, to] of windows(start, end)) {
    let page: string | null = null;
    do {
      const q = new URLSearchParams({ starting_at: iso(from), ending_at: iso(to), bucket_width: '1d', limit: '31' });
      q.append('api_key_ids[]', keyId);
      q.append('group_by[]', 'model');
      if (page) q.set('page', page);
      const r = await fetch(`https://api.anthropic.com/v1/organizations/usage_report/messages?${q}`, {
        headers: { 'x-api-key': adminKey, 'anthropic-version': '2023-06-01' },
      });
      if (!r.ok) throw new ReportError(r.status, `usage report: ${await r.text()}`);
      const body = (await r.json()) as UsagePage;
      for (const bucket of body.data) {
        for (const u of bucket.results) {
          const p = PRICES[u.model ?? ''];
          if (!p) console.warn('cost: no price for model', u.model);
          const { input, output, cacheRead } = p ?? DEFAULT_PRICE;
          const tokensUsd =
            u.uncached_input_tokens * input +
            (u.cache_creation?.ephemeral_5m_input_tokens ?? 0) * input * 1.25 +
            (u.cache_creation?.ephemeral_1h_input_tokens ?? 0) * input * 2 +
            u.cache_read_input_tokens * cacheRead +
            u.output_tokens * output;
          cents += tokensUsd / 1e4; // per million tokens → cents
        }
        if (!refreshedAt || bucket.ending_at > refreshedAt) refreshedAt = bucket.ending_at;
      }
      page = body.has_more ? body.next_page : null;
    } while (page);
  }
  return { cents, refreshedAt };
}

function reply(body: string, status = 200): Response {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (status === 200) {
    headers['cache-control'] = 'public, max-age=300';
    headers['netlify-cdn-cache-control'] = `public, s-maxage=${TTL_S}, stale-while-revalidate=3600`;
  }
  return new Response(body, { status, headers });
}

export const config = { path: '/api/cost', method: 'GET', cache: 'manual' };
