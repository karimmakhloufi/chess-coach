// What the coach's Claude API key has cost, counted by the coach proxy itself
// (netlify/edge-functions/coach.ts) from the usage in each answer, and kept in Netlify Blobs.
// Read by netlify/edge-functions/cost.ts. Not in netlify/edge-functions/, so that it isn't a function.

import { getStore } from '@netlify/blobs';

/** The stored running total. */
export type CostTotal = {
  /** USD spent through the proxy. */
  usd: number;
  /** Answers counted. */
  answers: number;
  /** ISO time of the first answer counted. */
  since: string;
};

/** Token counts from a Messages API response (the `usage` object, streamed or not). */
export type Usage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
};

/**
 * Claude Sonnet 5.5, the only model the proxy lets through, in USD per million tokens.
 * Cache writes cost 1.25× input for the 5-minute cache, 2× for the 1-hour one.
 */
const PRICE = { input: 2, output: 10, cacheRead: 0.1 };

export function usageCost(u: Usage): number {
  const write5m = u.cache_creation?.ephemeral_5m_input_tokens;
  const write1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  // Without the breakdown, all cache writes are 5-minute ones (what the app asks for).
  const writes5m = write5m ?? (u.cache_creation_input_tokens ?? 0) - write1h;
  return (
    ((u.input_tokens ?? 0) * PRICE.input +
      writes5m * PRICE.input * 1.25 +
      write1h * PRICE.input * 2 +
      (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead +
      (u.output_tokens ?? 0) * PRICE.output) /
    1e6
  );
}

const KEY = 'total';
const store = () => getStore({ name: 'api-cost', consistency: 'strong' });

export async function readTotal(): Promise<CostTotal | null> {
  return (await store().get(KEY, { type: 'json' })) as CostTotal | null;
}

/** Adds one answer's cost. Conditional writes, retried, so that concurrent answers all count. */
export async function addCost(usd: number): Promise<void> {
  const s = store();
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await s.getWithMetadata(KEY, { type: 'json' });
    const prev = current?.data as CostTotal | undefined;
    const next: CostTotal = {
      usd: (prev?.usd ?? 0) + usd,
      answers: (prev?.answers ?? 0) + 1,
      since: prev?.since ?? new Date().toISOString(),
    };
    const { modified } = current?.etag
      ? await s.setJSON(KEY, next, { onlyIfMatch: current.etag })
      : await s.setJSON(KEY, next, { onlyIfNew: true });
    if (modified) return;
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 200));
  }
  console.error('cost: total not updated after 8 attempts, lost', usd);
}
